const GENERALS = require('./data/generals');
const UNITS = require('./data/units');
const MARCH_MAX_STEPS = 200;
const { hexDistance, hexKey, buildHexMap, findPathCost, getStartingZones, segmentEdgeKey, SEGMENT_DEFS, hexFacing, hexFacingRanged } = require('./HexUtils');
const TERRAINS = require('./data/terrains');
const SEGMENTS = require('./data/segments');
const maps = require('./maps');
const { effectiveSegments, gateTops } = require('../public/js/mapProps.js');
const { getTurnController } = require('./turns');
const rules = require('./rules');
const replay = require('./replay');
const { canSeeHex, resetLos } = require('./los');

const { RULES } = rules;

const MAP_RADIUS = 70;
// Derived from the map or rebuilt on load: never serialized
const TRANSIENT = new Set(['map', 'hexMap', 'unitMap', 'topMap', 'gates','terrainData', 'segmentData', 'heightData', 'mapCenter', '_events', '_moveTable', '_rng', '_losGrid', '_losCache', '_mainAreaCache']);

const clone = (o) => JSON.parse(JSON.stringify(o));

function generalAbility(generalData) {
  if (!generalData) return null;
  return generalData.activeAbility || rules.ABILITIES[generalData.id] || null;
}

function newUnitId(room) {
  room._unitCounter = (room._unitCounter || 0) + 1;
  return `u_${room._unitCounter}`;
}

class GameRoom {
  constructor(roomCode, hostId, options = {}) {
    this.roomCode = roomCode;
    this.hostId = hostId;
    this.players = [];
    this.spectators = [];
    this.phase = 'lobby'; // lobby | army_building | deployment | battle | ended
    this.budget = 5000;
    this.mapId = options.mapId || 'default';
    this.mode = options.mode || 'sequential';
    this.hexMap = {};
    this.unitMap = {}; // hexKey -> unit
    this.topMap = {}; // hexKey -> unit on the wall walk above that gate
    this.turn = 1;
    this.manche = 1;
    this.turnOrder = [];       // IDs des joueurs dans l'ordre d'initiative
    this.initiativeRolls = {}; // playerId -> { d20, strategy, total, playerName, generalName }
    this.currentTurnIndex = 0;
    this.winner = null;
    this.abilityCooldowns = {}; // playerId -> turnsRemaining
    this.activeEffects = []; // { type, targetPlayerId, turnsLeft, value }
    this.pendingAttacks = {}; // attackId -> pending attack data
    this._unitCounter = 0;
    this.settings = rules.defaultSettings();
    this.objectives = [];
    this.scores = {};
    this.stats = null;
    this.endReason = null;
    this.recordReplay = !!options.record;
    this.replay = null;
    this.spectatorSnapshots = [];
    this.balance = null; // terrain / segment / stance tables frozen at battle start (balance edits do not change running games)
    this._events = [];
    this._loadMap();
  }

  _terrains() { return this.balance ? this.balance.terrains : TERRAINS; }
  _segments() { return this.balance ? this.balance.segments : SEGMENTS; }

  moveTable() {
    if (!this.balance) return rules.MOVE_TABLE;
    if (!this._moveTable) this._moveTable = rules.movementTable(this.balance.segments);
    return this._moveTable;
  }

  // Dice: Math.random, or the seeded generator installed while a simultaneous turn resolves (deterministic replays)
  _random() { return this._rng ? this._rng() : Math.random(); }

  // Events produced by the rules (captures, ambushes, nightfall...) for the protocol to broadcast
  emitEvent(e) { this._events.push(e); }
  drainEvents() { const out = this._events; this._events = []; return out; }

  // ---- time of day ----
  timeOfDay(turn = this.turn) { return rules.timeOfDay(turn, this.settings.turnsPerHalfDay); }
  isNight(turn = this.turn) { return rules.isNightHour(this.timeOfDay(turn)); }
  dayNumber(turn = this.turn) { return rules.dayNumber(turn, this.settings.turnsPerHalfDay); }
  timeState() { return { timeOfDay: this.timeOfDay(), isNight: this.isNight(), day: this.dayNumber(), hoursPerTurn: rules.hoursPerTurn(this.settings.turnsPerHalfDay) }; }

  setSettings(patch) {
    if (this.phase !== 'lobby') return { error: 'Les paramètres ne peuvent être changés qu\'avant le début de la partie.' };
    const { settings, error } = rules.mergeSettings(this.settings, patch);
    if (error) return { error: `Paramètre invalide : ${error}.` };
    this.settings = settings;
    return { ok: true };
  }

  get turns() {
    return getTurnController(this.mode);
  }

  _loadMap() {
    let map;
    try { map = maps.getMap(this.mapId); } catch (e) { this.mapId = 'default'; map = maps.getMap('default'); }
    this.map = map;
    this.terrainData = maps.terrainLookup(map);
    this.segmentData = effectiveSegments(map.segments, map.decor, map.height);
    this.heightData = map.height || {};
    this.gates = gateTops(map.decor, map.height, map.segments);
    this.hexMap = buildHexMap(map);
    resetLos(this);
    this._applyMapEdits();
    const keys = Object.keys(this.hexMap);
    let sq = 0, sr = 0;
    for (const k of keys) { sq += this.hexMap[k].q; sr += this.hexMap[k].r; }
    this.mapCenter = keys.length ? { q: Math.round(sq / keys.length), r: Math.round(sr / keys.length) } : { q: 0, r: 0 };
  }

  // Map changes made during the battle (espions, bâtisseurs), persisted and re-applied over the shared map
  _applyMapEdits() {
    resetLos(this);
    const ed = this.mapEdits;
    if (!ed || (!Object.keys(ed.seg || {}).length && !Object.keys(ed.ter || {}).length)) return;
    this.segmentData = { ...this.segmentData };
    this.terrainData = { ...this.terrainData };
    for (const [k, t] of Object.entries(ed.seg || {})) {
      if (t) this.segmentData[k] = t; else delete this.segmentData[k];
    }
    for (const [k, t] of Object.entries(ed.ter || {})) {
      this.terrainData[k] = t;
      if (this.hexMap[k]) this.hexMap[k] = { ...this.hexMap[k], terrain: t };
    }
  }

  _editMap(kind, key, value) {
    this.mapEdits = this.mapEdits || { seg: {}, ter: {} };
    this.mapEdits[kind][key] = value;
    this._applyMapEdits();
  }

  ability(unit) {
    return rules.ability(unit, UNITS);
  }

  // Shared checks of the unit actions (sabotage, build, vanish): returns { unit, ab } or { error }
  _abilityUnit(playerId, unitId, type) {
    if (this.phase !== 'battle') return { error: 'Action possible seulement pendant la bataille.' };
    const unit = this.getPlayer(playerId)?.units.find(u => u.id === unitId);
    if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
    const ab = this.ability(unit);
    if (!ab || ab.type !== type) return { error: 'Cette unité n\'a pas cette capacité.' };
    if (unit.isFleeing) return { error: 'Unité en fuite.' };
    if (type === 'build') {
      if (unit.hasAttacked) return { error: 'Cette unité a déjà agi ce tour.' };
    } else if (unit.speedRemaining < ab.cost) return { error: `Il faut ${ab.cost} de vitesse.` };
    return { unit, ab };
  }

  // Friend's build_segment action: ladder on a cliff, chevaux de frise on an empty edge
  buildSegment(playerId, unitId, q, r) {
    const unit = this.getPlayer(playerId)?.units.find(u => u.id === unitId);
    if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
    const seg = this.segmentData[segmentEdgeKey(unit.q, unit.r, q, r)] || null;
    const kind = seg === 'cliff' ? 'echelle' : !seg ? 'chevaux_de_frise' : null;
    if (!kind) return { error: 'Ce segment ne peut pas être construit ici.' };
    return this.build(playerId, unitId, q, r, kind);
  }

  _neighbour(unit, q, r) {
    if (!Number.isInteger(q) || !Number.isInteger(r) || !this.hexMap[hexKey(q, r)]) return false;
    return hexDistance(unit.q, unit.r, q, r) === 1;
  }

  // Espion: destroys the infrastructure on the edge toward (q, r), or the bridge hex (q, r) if it is empty
  sabotage(playerId, unitId, q, r) {
    const c = this._abilityUnit(playerId, unitId, 'sabotage');
    if (c.error) return c;
    const { unit, ab } = c;
    if (!this._neighbour(unit, q, r)) return { error: 'Choisissez une case voisine.' };
    const ek = segmentEdgeKey(unit.q, unit.r, q, r), hk = hexKey(q, r);
    const opt = rules.sabotageOption(this.segmentData[ek] || null, this.terrainData[hk]);
    if (!opt) return { error: 'Rien à saboter ici.' };
    if (opt.target === 'hex' && this.unitMap[hk]) return { error: 'Le pont est occupé.' };
    const before = opt.target === 'edge' ? this.segmentData[ek] : this.terrainData[hk];
    if (opt.target === 'edge') this._editMap('seg', ek, opt.to); else this._editMap('ter', hk, opt.to);
    unit.speedRemaining = Math.max(0, rules.snap(unit.speedRemaining - ab.cost));
    const change = { kind: 'sabotage', unitId: unit.id, playerId, target: opt.target, q1: unit.q, r1: unit.r, q, r, from: before, to: opt.to };
    this._record('map_edit', change);
    if (this.mode !== 'simultaneous') this.emitEvent({ event: 'map_edit', ...change }); // simultaneous: announced in the playback
    return { ok: true, ...change };
  }

  // Bâtisseurs: builds on the edge toward (q, r) (barrière, chevaux de frise, échelle on a cliff, pont on a river)
  // or works the hex (q, r) (pont on a river hex, burns a forest)
  build(playerId, unitId, q, r, kind) {
    const c = this._abilityUnit(playerId, unitId, 'build');
    if (c.error) return c;
    const { unit, ab } = c;
    if (!this._neighbour(unit, q, r)) return { error: 'Choisissez une case voisine.' };
    const ek = segmentEdgeKey(unit.q, unit.r, q, r), hk = hexKey(q, r);
    const options = rules.buildOptions(this.segmentData[ek] || null, this.terrainData[hk]);
    const opt = options.find(o => o.id === kind);
    if (!opt) return { error: 'Construction impossible ici.' };
    const def = RULES.abilities.build_kinds[kind];
    if (opt.target === 'hex' && kind === 'pont' && this.unitMap[hk]) return { error: 'Case occupée.' };
    const before = opt.target === 'edge' ? (this.segmentData[ek] || null) : this.terrainData[hk];
    const to = opt.target === 'edge' ? def.edgeTo : def.terrainTo;
    if (opt.target === 'edge') this._editMap('seg', ek, to); else this._editMap('ter', hk, to);
    unit.speedRemaining = Math.max(0, rules.snap(unit.speedRemaining - ab.cost));
    const change = { kind, unitId: unit.id, playerId, target: opt.target, q1: unit.q, r1: unit.r, q, r, from: before, to };
    this._record('map_edit', change);
    if (this.mode !== 'simultaneous') this.emitEvent({ event: 'map_edit', ...change }); // simultaneous: announced in the playback
    return { ok: true, ...change };
  }

  // Assassin: disappears for the rest of the day when no enemy is within its ability range
  vanish(playerId, unitId) {
    const c = this._abilityUnit(playerId, unitId, 'ambush');
    if (c.error) return c;
    const { unit, ab } = c;
    if (unit.vanishedDay === this.dayNumber()) return { error: 'Déjà disparu pour la journée.' };
    for (const p of this.players) {
      if (p.id === playerId || this.areAllies(playerId, p.id)) continue;
      for (const e of p.units) if (e.q !== null && hexDistance(e.q, e.r, unit.q, unit.r) <= ab.range && this.canSee(playerId, e)) return { error: `Un ennemi est à moins de ${ab.range} cases.` };
    }
    unit.vanishedDay = this.dayNumber();
    unit.revealedUntilRound = null;
    unit.speedRemaining = Math.max(0, rules.snap(unit.speedRemaining - ab.cost));
    this._record('vanish', { u: unit.id });
    return { ok: true, unitId: unit.id };
  }

  setMap(mapId) {
    if (this.phase !== 'lobby') return { error: 'La carte ne peut être changée qu\'avant le début de la partie.' };
    if (!maps.mapExists(mapId)) return { error: 'Carte introuvable.' };
    this.mapId = mapId;
    this._loadMap();
    return { ok: true };
  }

  addPlayer(id, name, extra = {}) {
    this.players.push({
      ...extra,
      id,
      name,
      generalId: null,
      generalUnit: null,  // placed general unit
      units: [],          // bought units
      placedUnits: {},    // unitId -> { q, r }
      isReady: false,
      isEliminated: false,
    });
  }

  getPlayer(id) {
    return this.players.find(p => p.id === id);
  }

  removePlayer(id) {
    this.players = this.players.filter(p => p.id !== id);
  }

  publicPlayers() {
    return this.players.map(p => {
      const gd = GENERALS.find(g => g.id === p.generalId);
      return {
        id: p.id,
        name: p.name,
        generalId: p.generalId,
        generalName: gd ? gd.name : null,
        isReady: !!p.isReady,
        armySubmitted: !!p.armySubmitted,
        isEliminated: !!p.isEliminated,
        isBot: !!p.isBot,
        connected: p.connected !== false,
        color: p.color || '#4a90d9',
        flag: p.flag || null,
        side: this.mapSides() ? (p.side || null) : null,
        budget: this.budgetOf(p),
      };
    });
  }

  // ---- siege sides (maps with map.sides, e.g. Col de Kankoku): each player picks attacker or defender ----
  mapSides() { return this.map && Array.isArray(this.map.sides) && this.map.sides.length >= 2 ? this.map.sides : null; }
  setPlayerSide(playerId, side) {
    const sides = this.mapSides();
    const p = this.getPlayer(playerId);
    if (!sides || !p) return { error: 'Cette carte n\'a pas de camps.' };
    if (side !== null && !sides.some(s => s.id === side)) return { error: 'Camp inconnu.' };
    const zones = (this.map.zones || []).filter(z => z.side === side).length;
    if (side && this.players.filter(o => o !== p && o.side === side).length >= zones) return { error: 'Ce camp est complet.' };
    p.side = side || null;
    return { ok: true };
  }
  // Gold a player recruits with: the room budget, plus the attackers' bonus on a siege map
  budgetOf(p) {
    const bonus = this.settings && this.settings.attackerBonus || 0;
    if (!p || !bonus || !this.mapSides() || p.side !== 'attacker') return this.budget;
    return this.budget + bonus;
  }
  // Every player has a side, each side has at least one player and no more than its zones (null when fine)
  sidesProblem() {
    const sides = this.mapSides();
    if (!sides) return null;
    if (this.players.some(p => !p.side)) return 'Chaque joueur doit choisir un camp (attaquant ou défenseur).';
    for (const s of sides) {
      const n = this.players.filter(p => p.side === s.id).length;
      const zones = (this.map.zones || []).filter(z => z.side === s.id).length;
      if (!n) return `Il faut au moins un joueur dans le camp « ${s.name} ».`;
      if (n > zones) return `Trop de joueurs dans le camp « ${s.name} » (${zones} au plus).`;
    }
    return null;
  }

  // Team mode (lobby option): players under the same flag are allies (no attacks between them, shared victory)
  get options() { return { teamMode: !!(this.settings && this.settings.teamMode) }; }

  areAllies(aId, bId) {
    if (aId === bId) return true;
    const a = this.getPlayer(aId), b = this.getPlayer(bId);
    if (this.mapSides() && a && b && a.side && b.side) return a.side === b.side;
    if (!this.options.teamMode) return false;
    return !!(a && b && a.flag && a.flag === b.flag);
  }

  publicSpectators() {
    return this.spectators.map(s => ({ id: s.id, name: s.name, connected: s.connected !== false }));
  }

  getLobbyState() {
    return {
      roomCode: this.roomCode,
      hostId: this.hostId,
      phase: this.phase,
      budget: this.budget,
      mapId: this.mapId,
      mapName: this.map ? this.map.name : this.mapId,
      mode: this.mode,
      settings: this.settings,
      players: this.publicPlayers(),
      spectators: this.publicSpectators(),
      takenGenerals: this.players.filter(p => p.generalId).map(p => p.generalId),
      sides: this.mapSides(),
      sideZones: this.mapSides() ? Object.fromEntries(this.mapSides().map(s => [s.id, (this.map.zones || []).filter(z => z.side === s.id).length])) : null,
      options: this.options,
    };
  }

  startGame() {
    this.phase = 'army_building';
    for (const p of this.players) p.isReady = false;
  }

  submitArmy(playerId, unitList) {
    // unitList: [{ typeId, count }]
    const player = this.getPlayer(playerId);
    if (!player) return { error: 'Joueur introuvable.' };

    if (!Array.isArray(unitList)) return { error: 'Armée invalide.' };

    let totalCost = 0;
    let totalCount = 0;
    for (const entry of unitList) {
      const unitData = entry && Object.prototype.hasOwnProperty.call(UNITS, entry.typeId) ? UNITS[entry.typeId] : null;
      if (!unitData) return { error: `Unité inconnue: ${entry && entry.typeId}` };
      if (!Number.isInteger(entry.count) || entry.count < 0 || entry.count > 200) return { error: 'Quantité invalide.' };
      totalCost += unitData.cost * entry.count;
      totalCount += entry.count;
    }
    if (totalCount > 200) return { error: 'Trop d\'unités.' };

    const budget = this.budgetOf(player);
    if (totalCost > budget) {
      return { error: `Budget dépassé. Max: ${budget}, utilisé: ${totalCost}` };
    }

    // Add the general as a special unit
    const generalData = GENERALS.find(g => g.id === player.generalId);
    if (!generalData) return { error: 'Général non sélectionné.' };

    const units = [];
    for (const { typeId, count } of unitList) {
      for (let i = 0; i < count; i++) units.push(this._createUnit(typeId, playerId));
    }

    const generalUnit = {
      id: newUnitId(this),
      playerId,
      typeId: 'general',
      name: generalData.name,
      isGeneral: true,
      generalId: generalData.id,
      vitality: generalData.vitality,
      maxVitality: generalData.vitality,
      force: generalData.force,
      strategy: generalData.strategy,
      charisma: generalData.charisma,
      power: generalData.power != null ? generalData.power : 5,
      armor: generalData.armor,
      maxArmor: generalData.armor,
      intimidation: generalData.intimidation != null ? generalData.intimidation : Math.floor(generalData.charisma / 2),
      speed: 4,
      range: 1,
      visionRange: generalData.strategy, // 1 hex = 100m
      hasMoved: false,
      hasAttacked: false,
      hasUsedAbility: false,
      abilityCooldown: 0,
      q: null,
      r: null,
      buffs: [],
      category: 'Général',
      kingdom: generalData.kingdom,
      activeAbility: generalAbility(generalData),
      passiveAbility: generalData.passiveAbility,
      citation: generalData.citation,
      speedRemaining: 0,
      isFleeing: false,
      facing: 5,
    };

    player.units = [generalUnit, ...units];
    player.generalUnit = generalUnit;
    player.isReady = true;
    player.armySubmitted = true;

    return { ok: true };
  }

  _createUnit(typeId, playerId) {
    const data = UNITS[typeId];
    return {
      id: newUnitId(this),
      playerId,
      typeId,
      name: data.name,
      isGeneral: false,
      vitality: data.vitality,
      maxVitality: data.maxVitality,
      morale: data.morale,
      maxMorale: data.maxMorale,
      attack: data.attack,
      power: data.power,
      defense: data.defense,
      armor: data.armor,
      maxArmor: data.armor,
      intimidation: data.intimidation,
      speed: data.speed,
      range: data.range,
      visionRange: 3,
      hasMoved: false,
      hasAttacked: false,
      q: null,
      r: null,
      buffs: [],
      category: data.category,
      bonus: data.bonus || null,
      bonusType: data.bonusType || null,
      bonusValue: data.bonusValue ?? null,
      bonusRange: data.bonusRange ?? null,
      bonusCost: data.bonusCost ?? null,
      stance: 'combat',
      speedRemaining: 0,
      isFleeing: false,
      facing: 5,
    };
  }

  allArmiesSubmitted() {
    return this.players.every(p => p.isReady);
  }

  startDeployment() {
    this.phase = 'deployment';
    this._mainAreaCache = null;
    const zones = this._assignZones();
    this.players.forEach((p, i) => {
      p.startingZone = zones[i];
      p.isReady = false;
    });
    this.players.forEach(p => this._autoDeployPlayer(p));
  }

  // Deployment zone of each player (same order as this.players), drawn at random every game:
  // siege maps: a zone of the player's side; fixed zones: the first ones, shuffled (team mode: allies on the same side);
  // generated zones: shuffled as well
  _assignZones() {
    const shuffle = (a) => { if (this.map.shuffleZones === false || this.tutorial) return a; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this._random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const n = this.players.length;
    const sides = this.mapSides();
    const all = (this.map.zones || []).length;
    if (sides && all >= n) {
      const zones = getStartingZones(all, MAP_RADIUS, this.budget, this.map);
      if (zones && zones.length === all) {
        const pools = {};
        zones.forEach((z, i) => { const s = this.map.zones[i].side; (pools[s] || (pools[s] = [])).push(z); });
        for (const k of Object.keys(pools)) shuffle(pools[k]);
        const rest = shuffle(zones.slice());
        const used = new Set();
        return this.players.map(p => {
          const z = (pools[p.side] || []).find(x => !used.has(x)) || rest.find(x => !used.has(x));
          used.add(z);
          return z;
        });
      }
    }
    const zones = getStartingZones(n, MAP_RADIUS, this.budget, this.map);
    const idx = shuffle([...zones.keys()]);
    if (this.options.teamMode && zones.every(z => z.mapZone != null)) {
      // allies on the same side of the map: zone side = zone.side or the part of its name before " — "
      const sideOf = (z) => { const d = this.map.zones[z.mapZone] || {}; return d.side || String(d.name || '').split(' — ')[0] || null; };
      const groups = {};
      zones.forEach((z, i) => { const s = sideOf(z); (groups[s] || (groups[s] = [])).push(i); });
      const teams = {};
      this.players.forEach((p, i) => { const t = p.flag || p.id; (teams[t] || (teams[t] = [])).push(i); });
      const gList = shuffle(Object.values(groups)), tList = shuffle(Object.values(teams));
      const fits = gList.length === tList.length && tList.every(t => gList.some(g => g.length === t.length));
      if (fits) {
        const out = new Array(n);
        const left = gList.slice();
        for (const t of tList.sort((a, b) => b.length - a.length)) {
          const gi = left.findIndex(g => g.length === t.length);
          const g = shuffle(left.splice(gi, 1)[0].slice());
          t.forEach((pi, j) => { out[pi] = zones[g[j]]; });
        }
        return out;
      }
    }
    return idx.map(i => zones[i]);
  }

  _autoDeployPlayer(player) {
    const zone = player.startingZone;
    if (!zone || !zone.tiles) return;
    const taken = new Set();
    for (const p of this.players) for (const u of p.units) if (u.q !== null) taken.add(hexKey(u.q, u.r));
    const free = zone.tiles
      .filter(t => { const k = hexKey(t.q, t.r); return this.hexMap[k] && this.hexMap[k].terrain !== 'river' && !taken.has(k); })
      .sort(() => this._random() - 0.5);
    const enemies = this.players.filter(p => p.id !== player.id && p.startingZone).map(p => p.startingZone);
    const bq = enemies.length ? Math.round(enemies.reduce((s, z) => s + z.q, 0) / enemies.length) : 0;
    const br = enemies.length ? Math.round(enemies.reduce((s, z) => s + z.r, 0) / enemies.length) : 0;
    const ordered = [...player.units.filter(u => u.isGeneral), ...player.units.filter(u => !u.isGeneral)];
    for (const unit of ordered) {
      if (unit.q !== null) continue;
      const i = free.findIndex(t => this.canDeployAt(unit, t.q, t.r));
      if (i < 0) continue;
      const [tile] = free.splice(i, 1);
      unit.q = tile.q;
      unit.r = tile.r;
      unit.facing = hexFacing(tile.q, tile.r, bq, br);
    }
  }

  // Hexes of the main connected area of the map for foot or mounted units (largest set of hexes linked by passable
  // steps). A unit deployed outside it could never leave its pocket (fenced field for cavalry, cliff-ringed hilltop…)
  _mainArea(mounted) {
    const key = mounted ? 'mounted' : 'foot';
    this._mainAreaCache = this._mainAreaCache || {};
    if (this._mainAreaCache[key]) return this._mainAreaCache[key];
    const table = this.moveTable();
    const label = new Map();
    let best = null;
    for (const start of Object.keys(this.hexMap)) {
      if (label.has(start)) continue;
      const comp = new Set([start]);
      label.set(start, comp);
      const stack = [start];
      while (stack.length) {
        const k = stack.pop();
        const [q, r] = k.split(',').map(Number);
        for (const [dq, dr] of rules.DIRS) {
          const nq = q + dq, nr = r + dr, nk = hexKey(nq, nr);
          if (!this.hexMap[nk] || label.has(nk)) continue;
          const c = rules.stepCost(table, this.hexMap[k], this.hexMap[nk], this.segmentData[segmentEdgeKey(q, r, nq, nr)] || null, mounted);
          if (!isFinite(c)) continue;
          label.set(nk, comp);
          comp.add(nk);
          stack.push(nk);
        }
      }
      if (!best || comp.size > best.size) best = comp;
    }
    this._mainAreaCache[key] = best || new Set();
    return this._mainAreaCache[key];
  }

  canDeployAt(unit, q, r) {
    return this._mainArea(rules.isMounted(unit)).has(hexKey(q, r));
  }

  // Zone hexes where foot / mounted units would be stuck, for the deployment UI
  _deployBlocked(zone) {
    const out = { foot: [], mounted: [] };
    for (const t of (zone && zone.tiles) || []) {
      const k = hexKey(t.q, t.r);
      if (!this._mainArea(false).has(k)) out.foot.push(k);
      if (!this._mainArea(true).has(k)) out.mounted.push(k);
    }
    return out;
  }

  getDeploymentState(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return null;
    const general = GENERALS.find(g => g.id === player.generalId);
    const occupiedHexes = {};
    for (const unit of player.units) {
      if (unit.q !== null) occupiedHexes[hexKey(unit.q, unit.r)] = { unitId: unit.id, playerId: player.id };
    }
    return {
      phase: 'deployment',
      myId: playerId,
      mapId: this.mapId,
      mode: this.mode,
      budget: this.budget,
      showObjectives: this.isCapture(),
      isReady: !!player.isReady,
      startingZone: player.startingZone,
      blockedTiles: this._deployBlocked(player.startingZone),
      units: player.units,
      placedUnits: player.placedUnits,
      generalData: general,
      occupiedHexes,
      players: this.publicPlayers(),
      spectators: this.publicSpectators(),
    };
  }

  serialize() {
    const out = {};
    for (const [k, v] of Object.entries(this)) {
      if (TRANSIENT.has(k)) continue;
      out[k] = v;
    }
    out.players = this.players.map(p => ({ ...p, generalUnit: null }));
    return JSON.parse(JSON.stringify(out));
  }

  static deserialize(data) {
    const room = new GameRoom(data.roomCode, data.hostId, { mapId: data.mapId || 'default', mode: data.mode || 'sequential' });
    for (const [k, v] of Object.entries(data)) {
      if (TRANSIENT.has(k)) continue;
      room[k] = v;
    }
    room.spectators = room.spectators || [];
    room.manche = room.manche || 1;
    room.turn = room.turn || 1;
    room.turnOrder = room.turnOrder || [];
    room.pendingAttacks = room.pendingAttacks || {};
    room.activeEffects = room.activeEffects || [];
    room.settings = rules.mergeSettings(rules.defaultSettings(), room.settings).settings;
    room.objectives = room.objectives || [];
    room.scores = room.scores || {};
    room.spectatorSnapshots = room.spectatorSnapshots || [];
    room._events = [];
    for (const p of room.players) p.generalUnit = p.units.find(u => u.isGeneral) || null;
    room._loadMap();
    room._rebuildUnitMap();
    return room;
  }

  placeUnit(playerId, unitId, q, r) {
    const player = this.getPlayer(playerId);
    if (!player) return { error: 'Joueur introuvable.' };
    if (!Number.isInteger(q) || !Number.isInteger(r)) return { error: 'Case invalide.' };
    if (player.isReady) return { error: 'Vous êtes déjà prêt.' };

    const zone = player.startingZone;
    if (!zone) return { error: 'Aucune zone de déploiement.' };
    const tileSet = new Set((zone.tiles || []).map(t => `${t.q},${t.r}`));
    if (!tileSet.has(`${q},${r}`)) return { error: 'Hors de la zone de déploiement.' };

    const key = hexKey(q, r);
    if (!this.hexMap[key]) return { error: 'Case invalide.' };

    // Pas de déploiement sur la rivière
    const terrain = this.hexMap[key]?.terrain;
    if (terrain === 'river') return { error: 'Impossible de se déployer sur la rivière.' };

    // Check if occupied
    const unit = player.units.find(u => u.id === unitId);
    if (!unit) return { error: 'Unité introuvable.' };
    const stuckMsg = (u) => (rules.isMounted(u)
      ? `${u.name} serait bloqué ici : les montures ne peuvent pas sortir de cette case (barrières, escaliers ou falaises).`
      : `${u.name} serait bloqué ici : cette case est fermée par des falaises ou des murs.`);
    if (!this.canDeployAt(unit, q, r)) return { error: stuckMsg(unit), code: 'deploy_stuck' };
    for (const p of this.players) {
      if (p === player) continue;
      for (const u of p.units) {
        if (u.q === q && u.r === r) return { error: 'Case déjà occupée.' };
      }
    }
    // Units start placed (auto-deployment): dropping a unit on one of ours swaps their places
    const other = player.units.find(u => u !== unit && u.q === q && u.r === r);
    if (other && unit.q !== null && !this.canDeployAt(other, unit.q, unit.r)) return { error: stuckMsg(other), code: 'deploy_stuck' };
    if (other) {
      other.q = unit.q;
      other.r = unit.r;
      if (unit.facing != null && other.q !== null) other.facing = unit.facing;
    }

    unit.q = q;
    unit.r = r;

    const enemyCenters = this.players
      .filter(p => p.id !== playerId && p.startingZone)
      .map(p => p.startingZone);
    if (enemyCenters.length > 0) {
      const bq = Math.round(enemyCenters.reduce((s, z) => s + z.q, 0) / enemyCenters.length);
      const br = Math.round(enemyCenters.reduce((s, z) => s + z.r, 0) / enemyCenters.length);
      unit.facing = hexFacing(q, r, bq, br);
    }

    return { ok: true };
  }

  setDeploymentReady(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return { error: 'Joueur introuvable.' };

    // Check general is placed — toujours chercher dans units (generalUnit peut être désynchronisé après désérialisation DynamoDB)
    const generalUnit = player.units.find(u => u.isGeneral);
    if (!generalUnit || generalUnit.q === null) {
      return { error: 'Vous devez placer votre général avant d\'être prêt.' };
    }

    player.isReady = true;
    return { ok: true };
  }

  allDeployed() {
    return this.players.every(p => p.isReady);
  }

  startBattle() {
    this.phase = 'battle';
    this._rebuildUnitMap();
    for (const p of this.players) {
      p.isReady = false;
      for (const u of p.units) {
        u.hasMoved = false;
        u.hasAttacked = false;
      }
    }
    this.objectives = (this.isCapture() ? this.map.objectives || [] : [])
      .filter(o => o && Number.isInteger(o.q) && Number.isInteger(o.r) && this.hexMap[hexKey(o.q, o.r)])
      .map(o => ({ id: o.id || hexKey(o.q, o.r), q: o.q, r: o.r, name: o.name || 'Objectif', type: o.type || 'flag', points: Number.isFinite(o.points) ? o.points : RULES.objectives.defaultPoints, owner: null }));
    this.scores = Object.fromEntries(this.players.map(p => [p.id, 0]));
    this.balance = { terrains: clone(TERRAINS), segments: clone(SEGMENTS), stances: clone(rules.stanceList()) };
    this._moveTable = null;
    this._initStats();
    this.turns.start(this);
    if (this.recordReplay) { this.replay = replay.createReplay(this); replay.keyframe(this.replay, this); }
    this._snapshotForSpectators();
  }

  // ---- statistics (end of battle recap) ----
  _initStats() {
    const players = {}, units = {};
    for (const p of this.players) {
      players[p.id] = { damageDealt: 0, damageTaken: 0, moraleDealt: 0, kills: 0, losses: 0, captures: 0, duelsWon: 0, duelsLost: 0 };
      for (const u of p.units) {
        if (u.q === null) continue;
        units[u.id] = { playerId: p.id, name: u.name, typeId: u.typeId, isGeneral: !!u.isGeneral, damageDealt: 0, damageTaken: 0, kills: 0, alive: true, fled: false };
      }
    }
    this.stats = { players, units };
  }

  _stat(unit, field, n = 1) {
    if (!this.stats || !unit) return;
    const us = this.stats.units[unit.id];
    if (us && field in us) us[field] += n;
    const ps = this.stats.players[unit.playerId];
    if (ps && field in ps) ps[field] += n;
  }

  _record(kind, data) {
    if (this.replay) replay.event(this.replay, this, kind, data);
  }

  _recordKeyframe() {
    if (this.replay) replay.keyframe(this.replay, this);
  }

  getReplay() {
    return this.phase === 'ended' ? replay.exportReplay(this.replay) : null;
  }

  getRecap() {
    if (!this.stats) return null;
    const alive = new Set();
    for (const p of this.players) for (const u of p.units) alive.add(u.id);
    const units = Object.entries(this.stats.units).map(([id, s]) => ({ id, ...s, alive: alive.has(id) }));
    return {
      winnerId: this.winner,
      winnerName: this.getPlayer(this.winner)?.name || null,
      endReason: this.endReason,
      turns: this.turn,
      scores: this.scores,
      objectives: this.objectives,
      players: this.players.map(p => ({
        id: p.id, name: p.name, color: p.color || '#4a90d9', generalId: p.generalId, isEliminated: !!p.isEliminated,
        points: this.scores[p.id] || 0,
        unitsAlive: units.filter(u => u.playerId === p.id && u.alive).length,
        unitsTotal: units.filter(u => u.playerId === p.id).length,
        objectivesHeld: this.objectives.filter(o => o.owner === p.id).length,
        ...(this.stats.players[p.id] || {}),
      })),
      units,
      replayAvailable: !!this.replay,
    };
  }

  // ---- spectators: delayed vision keeps the unit positions of the previous round ----
  _slimUnit(u, p) {
    return { id: u.id, playerId: p.id, typeId: u.typeId, name: u.name, isGeneral: !!u.isGeneral, category: u.category, q: u.q, r: u.r, ...(u.level ? { level: 1 } : {}), vitality: u.vitality, maxVitality: u.maxVitality, morale: u.morale, maxMorale: u.maxMorale, facing: u.facing, stance: u.stance || null, isFleeing: !!u.isFleeing, generalId: u.generalId || null, isMine: false };
  }

  _snapshotForSpectators() {
    if (this.settings.spectatorVision !== 'delayed') { this.spectatorSnapshots = []; return; }
    const units = [];
    for (const p of this.players) for (const u of p.units) if (u.q !== null) units.push(this._slimUnit(u, p));
    this.spectatorSnapshots = [...this.spectatorSnapshots, { turn: this.turn, units }].slice(-2);
  }

  _rollInitiative() {
    const activePlayers = this.players.filter(p => !p.isEliminated);
    this.initiativeRolls = {};
    for (const p of activePlayers) {
      const general = GENERALS.find(g => g.id === p.generalId);
      const strategy = general ? general.strategy : 10;
      const d20 = Math.floor(this._random() * 20) + 1;
      this.initiativeRolls[p.id] = {
        d20,
        strategy,
        total: strategy + d20,
        playerName: p.name,
        generalName: general?.name || '?',
      };
    }
    // Trier du plus grand au plus petit total (égalité : D20 le plus grand)
    this.turnOrder = activePlayers
      .slice()
      .sort((a, b) => {
        const aR = this.initiativeRolls[a.id];
        const bR = this.initiativeRolls[b.id];
        if (bR.total !== aR.total) return bR.total - aR.total;
        return bR.d20 - aR.d20;
      })
      .map(p => p.id);
    this.currentTurnIndex = 0;
  }

  _rebuildUnitMap() {
    this.unitMap = {};
    this.topMap = {};
    for (const p of this.players) {
      for (const u of p.units) {
        if (u.q !== null) (u.level ? this.topMap : this.unitMap)[hexKey(u.q, u.r)] = u;
      }
    }
  }

  // ---- two levels on the gates: the passage ("q,r", unitMap) and the wall walk above it ("q,r^", topMap) ----
  // unit.level = 1 when the unit stands on the wall walk above a gate (mapProps.gateTops)
  nodeOf(u) { return hexKey(u.q, u.r) + (u.level ? '^' : ''); }
  _nodeAt(k) {
    if (k.charAt(k.length - 1) !== '^') return this.hexMap[k] || null;
    const b = k.slice(0, -1);
    const h = this.gates && this.gates.tops[b];
    return h != null && this.hexMap[b] ? { terrain: 'plain', height: h } : null;
  }
  occupantAt(k) {
    if (k.charAt(k.length - 1) !== '^') return this.unitMap[k] || null;
    return (this.topMap || {})[k.slice(0, -1)] || null;
  }
  _vacate(u) {
    const m = u.level ? (this.topMap || (this.topMap = {})) : this.unitMap, k = hexKey(u.q, u.r);
    if (m[k] === u || !m[k]) delete m[k];
  }
  _occupy(u) { (u.level ? (this.topMap || (this.topMap = {})) : this.unitMap)[hexKey(u.q, u.r)] = u; }
  _setPos(u, q, r, level = 0) {
    u.q = q; u.r = r;
    if (level) u.level = 1; else delete u.level;
  }
  unitHeight(u) {
    if (u.level && this.gates && this.gates.tops[hexKey(u.q, u.r)] != null) return this.gates.tops[hexKey(u.q, u.r)];
    return this.heightData[hexKey(u.q, u.r)] || 0;
  }
  // Wall-walk connection between two nodes (direct access: rampart, stairs, ladder, wall walk of the next gate)
  linked(a, b) { const l = this.gates && this.gates.links[a]; return !!l && l.includes(b); }
  // Melee between two units: neighbours on the ground, or a direct access when one of them is on a wall walk
  meleeReach(a, b) {
    if (!a.level && !b.level) return hexDistance(a.q, a.r, b.q, b.r) <= 1;
    return this.linked(this.nodeOf(a), this.nodeOf(b));
  }
  // How a can strike t from where it stands: 'melee', 'ranged' or null (out of reach). Never straight down or up
  // through a gate; melee with a unit on a wall walk needs a direct access, a shooter next to it without one fires
  combatKind(a, t) { return rules.combatKind(a, t, this.gates, (k) => this.heightData[k] || 0); }
  reachOpts() { return this.gates ? { tops: this.gates.tops, links: this.gates.links } : {}; }
  // Two nodes one step apart: ground neighbours, or a wall-walk connection
  isStep(a, b) {
    if (this.linked(a, b)) return true;
    if (a.charAt(a.length - 1) === '^' || b.charAt(b.length - 1) === '^') return false;
    const [aq, ar] = a.split(',').map(Number), [bq, br] = b.split(',').map(Number);
    return hexDistance(aq, ar, bq, br) === 1;
  }
  // Cost of one step between two nodes ("q,r" / "q,r^"), Infinity when it is not a legal step
  stepCostNodes(unit, a, b) {
    const ta = a.charAt(a.length - 1) === '^', tb = b.charAt(b.length - 1) === '^';
    const [aq, ar] = (ta ? a.slice(0, -1) : a).split(',').map(Number);
    const [bq, br] = (tb ? b.slice(0, -1) : b).split(',').map(Number);
    const from = this._nodeAt(a), to = this._nodeAt(b);
    if (!from || !to) return Infinity;
    const mounted = rules.isMounted(unit);
    const link = this.linked(a, b);
    if (!link && (ta || tb || hexDistance(aq, ar, bq, br) !== 1)) return Infinity;
    if (link && mounted) return Infinity;
    let seg = this.segmentData[segmentEdgeKey(aq, ar, bq, br)] || null;
    if (link && seg !== 'escalier' && seg !== 'echelle') seg = null;
    return rules.stepCost(this.moveTable(), from, to, seg, mounted);
  }

  getCurrentPlayerId() {
    return this.turns.currentPlayerId(this);
  }

  canAct(playerId) {
    return this.turns.canAct(this, playerId);
  }

  // Compute visible hexes for a player (an eliminated player watches with the vision of every player still alive)
  getVisibleHexes(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return new Set();
    if (player.isEliminated && this.phase === 'battle') {
      const all = new Set();
      for (const p of this.players) if (!p.isEliminated) for (const k of this._visibleHexesOf(p)) all.add(k);
      return all;
    }
    return this._visibleHexesOf(player);
  }

  // RULES.vision: range = Strategy (min 3), 2 inside a forest, spies 6 / 4; +1 per level above the target, generals
  // +2 per level of their own hex. Forest hexes deeper than forestSight (spies: 4) are not seen from outside, and
  // everything must be in line of sight (game/los.js: relief, canopies, buildings, walls)
  _visibleHexesOf(player) {
    const visible = new Set();
    const night = this.phase === 'battle' && this.isNight();
    for (const unit of player.units) {
      if (unit.q === null) continue;
      for (const k of this._unitVision(unit, night)) visible.add(k);
    }
    return visible;
  }

  _unitVision(unit, night) {
    const V = RULES.vision;
    const inForest = (this.terrainData[hexKey(unit.q, unit.r)] || 'plain') === 'forest';
    const spy = unit.typeId === V.spyTypeId || unit.typeId === RULES.concealment.spyTypeId;
    let baseRange = spy ? (inForest ? V.spy.forestRange : V.spy.range) : (inForest ? V.forestRange : Math.max(V.unitRange, unit.visionRange || 0));
    if (night) baseRange = Math.max(RULES.night.visionMin, Math.floor(baseRange * RULES.night.visionFactor));
    const forestSight = spy ? V.spy.forestSight : V.forestSight;
    const general = !!unit.isGeneral;
    const ck = `${unit.q},${unit.r}${unit.level ? '^' : ''}|${baseRange}|${forestSight}|${general ? 1 : 0}`;
    if (!this._losCache) this._losCache = new Map();
    const hit = this._losCache.get(ck);
    if (hit) return hit;
    const myHeight = unit.level ? this.unitHeight(unit) : (this.heightData[hexKey(unit.q, unit.r)] || 0);
    const heightBonus = general ? myHeight * V.generalHeightFactor : myHeight;
    const maxRange = baseRange + heightBonus;
    const out = [];
    const sight = { forestSight, seesOverLowerForest: general, fromHeight: unit.level ? myHeight : null };
    for (let dq = -maxRange; dq <= maxRange; dq++) {
      for (let dr = Math.max(-maxRange, -dq - maxRange); dr <= Math.min(maxRange, -dq + maxRange); dr++) {
        const q = unit.q + dq, r = unit.r + dr;
        const key = hexKey(q, r);
        if (!this.hexMap[key]) continue;
        const d = hexDistance(unit.q, unit.r, q, r);
        const targetHeight = this.heightData[key] || 0;
        const effectiveRange = general ? maxRange : baseRange + Math.max(0, myHeight - targetHeight);
        if (d > effectiveRange) continue;
        if (!inForest && this.terrainData[key] === 'forest' && d > forestSight) continue;
        if (!canSeeHex(this, unit, { q, r }, d, sight)) continue;
        out.push(key);
      }
    }
    if (this._losCache.size > 4000) this._losCache.clear();
    this._losCache.set(ck, out);
    return out;
  }

  // ---- concealment (ambushes) ----
  _inCover(q, r) {
    return RULES.concealment.terrains.includes(this.terrainData[hexKey(q, r)]);
  }

  _isRevealed(unit) {
    return unit.revealedUntilRound != null && unit.revealedUntilRound >= this.turn;
  }

  // Hidden from this viewer at (q, r)? Cover terrain, not revealed, no viewer unit adjacent / spy within range
  isConcealedFrom(viewerId, unit, q = unit.q, r = unit.r) {
    if (unit.playerId && this.areAllies(viewerId, unit.playerId)) return false;
    if (this._assassinHidden(viewerId, unit, q, r)) return true;
    if ((!this._inCover(q, r) && !this._vanished(unit)) || this._isRevealed(unit)) return false;
    if (this.activeEffects.some(e => e.type === 'reveal_hidden' && e.targetPlayerId === viewerId)) return false;
    const viewer = this.getPlayer(viewerId);
    if (!viewer) return true;
    const c = RULES.concealment;
    for (const v of viewer.units) {
      if (v.q === null) continue;
      const d = hexDistance(v.q, v.r, q, r);
      if (d <= c.revealDistance || (v.typeId === c.spyTypeId && d <= c.spyDistance)) return false;
    }
    return true;
  }

  // The single visibility predicate: fog of war + concealment. vis = getVisibleHexes(viewerId) (optional cache)
  canSee(viewerId, unit, q = unit.q, r = unit.r, vis = null) {
    if (!unit || q === null || q === undefined) return false;
    if (unit.playerId === viewerId) return true;
    const visible = vis || this.getVisibleHexes(viewerId);
    if (!visible.has(hexKey(q, r))) return false;
    return !this.isConcealedFrom(viewerId, unit, q, r);
  }

  // Assassin: invisible to an enemy with no unit within RULES.vision.assassinHiddenBeyond hexes (any terrain)
  _assassinHidden(viewerId, unit, q = unit.q, r = unit.r) {
    const ab = this.ability(unit);
    if (!ab || ab.type !== 'ambush') return false;
    const viewer = this.getPlayer(viewerId);
    if (!viewer || viewer.isEliminated) return false;
    const lim = RULES.vision.assassinHiddenBeyond;
    return viewer.units.every(v => v.q === null || hexDistance(v.q, v.r, q, r) > lim);
  }

  _reveal(unit, rounds = RULES.concealment.revealRounds) {
    unit.revealedUntilRound = Math.max(unit.revealedUntilRound || 0, this.turn + rounds);
    unit.vanishedDay = null;
  }

  // Assassin that used its ability today (hidden anywhere, like in a forest)
  _vanished(unit) {
    return unit.vanishedDay != null && unit.vanishedDay === this.dayNumber();
  }

  _enemyAdjacent(unit) {
    for (const p of this.players) {
      if (p.id === unit.playerId || this.areAllies(unit.playerId, p.id)) continue;
      for (const e of p.units) if (e.q !== null && hexDistance(e.q, e.r, unit.q, unit.r) === 1) return true;
    }
    return false;
  }

  findUnit(unitId) {
    for (const p of this.players) {
      const u = p.units.find(x => x.id === unitId);
      if (u) return u;
    }
    return null;
  }

  _commonState() {
    return {
      phase: this.phase,
      turn: this.turn,
      manche: this.manche,
      currentPlayerId: this.getCurrentPlayerId(),
      mapId: this.mapId,
      mode: this.mode,
      budget: this.budget,
      players: this.players.map(p => ({
        id: p.id,
        name: p.name,
        generalId: p.generalId,
        isEliminated: !!p.isEliminated,
        connected: p.connected !== false,
        unitCount: p.units.length,
        color: p.color || '#4a90d9',
        mapZone: p.startingZone && Number.isInteger(p.startingZone.mapZone) ? p.startingZone.mapZone : null,
      })),
      spectators: this.publicSpectators(),
      turnOrder: this.turnOrder,
      initiativeRolls: this.initiativeRolls,
      winner: this.winner,
      endReason: this.endReason,
      turnDeadline: this.turnDeadline || null,
      turnEndsAt: this.turnEndsAt || null,
      settings: this.settings,
      ...this.timeState(),
      objectives: this.objectives,
      scores: this.scores,
      movementRules: this.moveTable(),
      mapEdits: this.mapEdits || null,
      recap: this.phase === 'ended' ? this.getRecap() : null,
    };
  }

  getSpectatorState(spectatorId) {
    const vision = this.phase === 'ended' ? 'full' : this.settings.spectatorVision;
    let units = [];
    if (vision === 'full') {
      for (const p of this.players) {
        for (const u of p.units) {
          if (u.q === null) continue;
          units.push({ ...u, march: undefined, isMine: false, playerId: p.id });
        }
      }
    } else if (vision === 'delayed') {
      units = (this.spectatorSnapshots[0] && this.spectatorSnapshots.length > 1) ? this.spectatorSnapshots[0].units : [];
    }
    const delayedTurn = vision === 'delayed' && this.spectatorSnapshots.length > 1 ? this.spectatorSnapshots[0].turn : null;
    return {
      ...this._commonState(),
      myId: spectatorId,
      isSpectator: true,
      spectatorVision: vision,
      delayedTurn,
      generalData: null,
      visibleHexes: vision === 'off' ? [] : Object.keys(this.hexMap),
      units,
      myUnits: [],
      activeEffects: vision === 'full' ? this.activeEffects : [],
      ...(this.turns.stateFor ? this.turns.stateFor(this, null) : {}),
    };
  }

  getGameState(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return null;
    const visibleHexes = this.getVisibleHexes(playerId);
    const general = GENERALS.find(g => g.id === player.generalId);

    // Build visible units list
    const visibleUnits = [];
    const enemies = this.players.filter(p => p.id !== playerId && !p.isEliminated);
    const concealedOf = (u) => u.q !== null && (this._inCover(u.q, u.r) || this._vanished(u)) && !this._isRevealed(u) && enemies.every(e => this.isConcealedFrom(e.id, u));
    const myUnits = player.units.map(u => ({ ...u, concealed: concealedOf(u) }));
    for (const p of this.players) {
      for (const u of p.units) {
        if (u.q === null) continue;
        if (p.id === playerId) {
          visibleUnits.push({ ...u, isMine: true, playerId: p.id, concealed: concealedOf(u) });
        } else if (player.isEliminated || this.canSee(playerId, u, u.q, u.r, visibleHexes)) {
          visibleUnits.push({ ...u, march: undefined, isMine: false, isAlly: this.areAllies(playerId, p.id), playerId: p.id });
        }
      }
    }
    const isCurrent = this.getCurrentPlayerId() === playerId;

    return {
      ...this._commonState(),
      myId: playerId,
      isSpectator: !!player.isEliminated,
      teamMode: this.options.teamMode,
      generalData: general,
      visibleHexes: Array.from(visibleHexes),
      units: visibleUnits,
      myUnits,
      activeEffects: this.activeEffects.filter(e => e.targetPlayerId === playerId),
      ...(() => {
        const ids = isCurrent && this.phase === 'battle' ? this.unitsAbleToAct(playerId, true) : [];
        return { actionsLeft: ids.length, actionUnitIds: ids };
      })(),
      ...(this.turns.stateFor ? this.turns.stateFor(this, playerId) : {}),
    };
  }

  // route: optional path chosen by the player ([[q, r], ...], origin excluded, ending on (targetQ, targetR));
  // without it the cheapest path is used
  moveUnit(playerId, unitId, targetQ, targetR, route = null, opts = {}) {
    const player = this.getPlayer(playerId);
    const unit = player?.units.find(u => u.id === unitId);
    if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
    if (!opts.keepMarch) unit.march = null;
    if (!Number.isInteger(targetQ) || !Number.isInteger(targetR) || !this.hexMap[hexKey(targetQ, targetR)]) return { error: 'Case invalide.' };
    if (unit.isFleeing) return { error: 'Unité en fuite.' };
    if (unit.speedRemaining <= 0) return { error: 'Plus de déplacement disponible.' };
    const lastStep = Array.isArray(route) && route.length ? route[route.length - 1] : null;
    const targetKey = hexKey(targetQ, targetR) + ((lastStep ? lastStep[2] : opts.level) ? '^' : '');
    if (!this._nodeAt(targetKey)) return { error: 'Case invalide.' };

    // Only units the mover can see block the path; the walk stops in front of a hidden unit (ambush)
    const vis = this.getVisibleHexes(playerId);
    const blocked = (k) => {
      const occ = this.occupantAt(k);
      return !!occ && this.canSee(playerId, occ, occ.q, occ.r, vis);
    };
    // Chariots drive through the enemy units they can see (striking each one), but never stop on one
    const ab = this.ability(unit);
    const drive = !!ab && ab.type === 'trample';
    const crossable = (k) => { const occ = this.occupantAt(k); return blocked(k) && !this.areAllies(playerId, occ.playerId); };
    if (drive && blocked(targetKey)) return { error: 'Case occupée.' };
    let found;
    if (route) {
      found = this._checkRoute(unit, route, blocked, drive ? crossable : null);
      if (found.error) return found;
      const end = found.path[found.path.length - 1];
      if (end[0] !== targetQ || end[1] !== targetR) return { error: 'Le chemin ne mène pas à cette case.' };
    } else {
      const startKey = this.nodeOf(unit);
      const { dist, prev } = rules.reachable(this.moveTable(), {
        start: { q: unit.q, r: unit.r, level: unit.level }, maxCost: unit.speedRemaining, minStep: rules.hasFullSpeed(unit), mounted: rules.isMounted(unit),
        hexAt: (k) => this.hexMap[k] || null, blocked, transit: drive ? crossable : null,
        segAt: (a, b, c, d) => this.segmentData[segmentEdgeKey(a, b, c, d)] || null, ...this.reachOpts(),
      });
      const p = targetKey === startKey ? [] : rules.pathFromPrev(prev, startKey, targetKey);
      if (!p) return { error: 'Chemin inaccessible.' };
      found = { path: p, cost: dist.get(targetKey) || 0 };
    }

    const fromQ = unit.q, fromR = unit.r, fromLevel = unit.level ? 1 : 0;
    let path = found.path;
    let ambush = null;
    const stop = path.findIndex((s) => {
      const occ = this.occupantAt(rules.stepKey(s));
      return !!occ && !(drive && crossable(rules.stepKey(s)));
    });
    if (stop !== -1) {
      const occ = this.occupantAt(rules.stepKey(path[stop]));
      ambush = { byUnitId: occ.id, q: occ.q, r: occ.r, playerId: occ.playerId };
      path = path.slice(0, stop);
    }
    while (drive && path.length && this.occupantAt(rules.stepKey(path[path.length - 1]))) path.pop();
    const moveCost = path.length ? this._pathCost(unit, fromQ, fromR, path) : 0;

    this._vacate(unit);
    if (path.length) {
      const end = path[path.length - 1];
      this._setPos(unit, end[0], end[1], end[2] ? 1 : 0);
      unit.hasMoved = true;
    }
    unit.speedRemaining = ambush ? 0 : Math.max(0, rules.snap(unit.speedRemaining - moveCost));
    this._occupy(unit);

    if (path.length > 0) {
      const last = path.length - 1;
      const prevQ = last === 0 ? fromQ : path[last - 1][0];
      const prevR = last === 0 ? fromR : path[last - 1][1];
      unit.facing = hexFacing(prevQ, prevR, path[last][0], path[last][1]);
    }
    if (ambush) {
      const amb = this.findUnit(ambush.byUnitId);
      if (amb) {
        this._reveal(amb);
        unit.facing = hexFacing(unit.q, unit.r, amb.q, amb.r);
      }
      this.emitEvent({ event: 'ambush', unitId: unit.id, playerId, byUnitId: ambush.byUnitId, byPlayerId: ambush.playerId, q: ambush.q, r: ambush.r });
    }
    this._record('move', { u: unit.id, path: [fromLevel ? [fromQ, fromR, 1] : [fromQ, fromR], ...path], ambush: ambush ? ambush.byUnitId : undefined });

    // Trample: the chariot strikes every enemy unit it drove through (no riposte)
    const trampledAttacks = [];
    if (drive) {
      for (let i = 0; i < path.length - 1 && unit.vitality > 0; i++) {
        const occ = this.unitMap[hexKey(path[i][0], path[i][1])];
        if (!occ || occ === unit || this.areAllies(playerId, occ.playerId)) continue;
        const tP = this.getPlayer(occ.playerId);
        const res = this._resolveCombat(unit, occ, true, 'rien');
        const log = this._applyCombat(unit, occ, true, 'rien', res, player, tP);
        log.trample = true;
        trampledAttacks.push({ combatLog: log, attackerPlayerId: playerId, targetPlayerId: occ.playerId, attackerId: unit.id, targetId: occ.id });
      }
    }

    return { ok: true, unitId: unit.id, fromQ, fromR, path, ambush, trampledAttacks };
  }

  // ---- Standing march orders: a destination beyond this turn's reach (docs/regles.md, "Marche sur plusieurs tours") ----
  // unit.march = { route: [[q, r], ...] (steps still to walk, origin excluded), dest: [q, r], facing?: 0-5 (taken on arrival) }.
  // Hidden from other players.

  // A march route: adjacent steps on the map over passable edges (units on the way are dealt with turn by turn)
  _checkMarchRoute(unit, route) {
    if (!Array.isArray(route) || !route.length || route.length > MARCH_MAX_STEPS) return { error: 'Chemin invalide.' };
    let cur = this.nodeOf(unit);
    const path = [];
    for (const step of route) {
      const s = this._step(step);
      if (!s) return { error: 'Chemin invalide.' };
      const k = rules.stepKey(s);
      if (!this._nodeAt(k) || !this.isStep(cur, k)) return { error: 'Chemin invalide.' };
      if (!isFinite(this.stepCostNodes(unit, cur, k))) return { error: 'Chemin infranchissable.' };
      path.push(s);
      cur = k;
    }
    return { path };
  }

  // A visible enemy next to the unit: the march stops (contact)
  marchContact(playerId, unit, vis = null) {
    const v = vis || this.getVisibleHexes(playerId);
    return this.players.some(p => p.id !== playerId && !p.isEliminated && !this.areAllies(playerId, p.id)
      && p.units.some(e => e.q !== null && hexDistance(e.q, e.r, unit.q, unit.r) === 1 && this.canSee(playerId, e, e.q, e.r, v)));
  }

  // Walks the part of the march this turn's speed pays for (one step is always allowed with full speed).
  // Returns the move result, or null when the unit did not move; updates or clears unit.march.
  _marchStep(playerId, unit) {
    if (!unit.march || unit.q === null) return null;
    if (unit.isFleeing) { unit.march = null; return null; }
    const vis = this.getVisibleHexes(playerId);
    if (this.marchContact(playerId, unit, vis)) { unit.march = null; return null; }
    const route = unit.march.route;
    const fresh = rules.hasFullSpeed(unit);
    let cur = this.nodeOf(unit), cost = 0, blockedAhead = false;
    const pre = [];
    for (const step of route) {
      const k = rules.stepKey(step);
      const occ = this.occupantAt(k);
      if (occ && this.canSee(playerId, occ, occ.q, occ.r, vis)) { blockedAhead = true; break; }
      const c = this.stepCostNodes(unit, cur, k);
      if (!isFinite(c)) { blockedAhead = true; break; }
      const next = rules.snap(cost + c);
      const minStep = !pre.length && fresh && unit.speedRemaining > 0;
      if (next > unit.speedRemaining + 1e-9 && !minStep) break;
      cost = next;
      pre.push(step.slice());
      cur = k;
      if (next > unit.speedRemaining + 1e-9) break;
    }
    if (!pre.length) {
      if (blockedAhead) unit.march = null; // a visible unit or an impassable edge on the way: the march is over
      return null;
    }
    const end = pre[pre.length - 1];
    const res = this.moveUnit(playerId, unit.id, end[0], end[1], pre, { keepMarch: true, level: end[2] ? 1 : 0 });
    if (!res || res.error) { unit.march = null; return null; }
    if (res.ambush || res.path.length < pre.length) unit.march = null;
    else {
      const rest = route.slice(pre.length);
      const facing = unit.march.facing;
      unit.march = rest.length ? { route: rest, dest: unit.march.dest, ...(facing != null ? { facing } : {}) } : null;
      if (!rest.length && facing != null) { unit.facing = facing; this._record('facing', { u: unit.id, f: facing }); }
    }
    if (unit.march && this.marchContact(playerId, unit)) unit.march = null;
    return res;
  }

  // move_unit with march: the unit walks what it can now and keeps the rest of the route for its next turns
  marchUnit(playerId, unitId, route) {
    const player = this.getPlayer(playerId);
    const unit = player?.units.find(u => u.id === unitId);
    if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
    if (unit.isFleeing) return { error: 'Unité en fuite.' };
    const chk = this._checkMarchRoute(unit, route);
    if (chk.error) return chk;
    unit.march = { route: chk.path, dest: chk.path[chk.path.length - 1].slice() };
    const move = unit.speedRemaining > 0 ? this._marchStep(playerId, unit) : null;
    return { ok: true, unitId, move, march: unit.march ? { route: unit.march.route.map(s => s.slice()), dest: unit.march.dest.slice() } : null };
  }

  cancelMarch(playerId, unitId) {
    const unit = this.getPlayer(playerId)?.units.find(u => u.id === unitId);
    if (!unit) return { error: 'Unité introuvable.' };
    unit.march = null;
    const order = this.sim && this.sim.orders && this.sim.orders[playerId] && this.sim.orders[playerId][unitId];
    if (order) delete order.marchRest; // simultaneous: this turn's order stays, the march does not go on
    if (this.sim && this.sim.marchPaused) delete this.sim.marchPaused[unitId];
    return { ok: true };
  }

  // Start of the owner's turn (sequential mode): every standing march goes on
  runMarches(playerId) {
    const player = this.getPlayer(playerId);
    if (!player || player.isEliminated || this.phase !== 'battle') return [];
    const out = [];
    for (const u of [...player.units]) {
      if (!u.march) continue;
      const res = this._marchStep(playerId, u);
      if (res) out.push(res);
      if (this.phase !== 'battle') break;
    }
    return out;
  }

  // A route chosen by the player: adjacent steps on the map, passable edges, no hex held by a unit the mover can see
  // (a chariot may cross visible enemies but not stop on one), total cost within the remaining speed
  // (one step is always allowed when the unit has not spent anything yet)
  _checkRoute(unit, route, blocked, crossable) {
    if (!Array.isArray(route) || !route.length || route.length > 60) return { error: 'Chemin invalide.' };
    let cur = this.nodeOf(unit), cost = 0;
    const path = [];
    for (const step of route) {
      const s = this._step(step);
      if (!s) return { error: 'Chemin invalide.' };
      const k = rules.stepKey(s);
      if (!this._nodeAt(k) || !this.isStep(cur, k)) return { error: 'Chemin invalide.' };
      const c = this.stepCostNodes(unit, cur, k);
      if (!isFinite(c)) return { error: 'Chemin infranchissable.' };
      if (blocked(k) && !(crossable && crossable(k))) return { error: 'Le chemin traverse une case occupée.' };
      cost = rules.snap(cost + c);
      path.push(s);
      cur = k;
    }
    if (crossable && crossable(cur)) return { error: 'Case occupée.' };
    const minStep = path.length === 1 && unit.speedRemaining > 0 && rules.hasFullSpeed(unit);
    if (cost > unit.speedRemaining + 1e-9 && !minStep) return { error: `Chemin trop long (coût ${cost}, vitesse ${unit.speedRemaining}).` };
    return { path, cost };
  }

  // from the unit's current node (call before it moves) along path
  _pathCost(unit, fromQ, fromR, path) {
    let cost = 0;
    let cur = hexKey(fromQ, fromR) + (unit.level && unit.q === fromQ && unit.r === fromR ? '^' : '');
    for (const s of path) {
      const k = rules.stepKey(s);
      const c = this.stepCostNodes(unit, cur, k);
      cost = rules.snap(cost + (isFinite(c) ? c : 1));
      cur = k;
    }
    return cost;
  }

  // A path step [q, r] or [q, r, 1] (wall walk above a gate), normalized, or null when malformed
  _step(step) {
    if (!Array.isArray(step) || !Number.isInteger(step[0]) || !Number.isInteger(step[1])) return null;
    if (step.length > 3 || (step.length === 3 && step[2] !== 1 && step[2] !== 0)) return null;
    return step[2] === 1 ? [step[0], step[1], 1] : [step[0], step[1]];
  }

  // Terrain and stance helpers
  _getTerrainMods(q, r) {
    const type = this.terrainData[`${q},${r}`];
    const t = this._terrains();
    return t[type] || t.plain;
  }

  _getStanceMods(unit) {
    if (this.balance) return this.balance.stances[unit.stance] || this.balance.stances.marche;
    return rules.getStance(unit.stance) || rules.getStance('marche');
  }

  _initUnitSpeedForTurn(unit) {
    if (unit.q === null) return;
    if (unit.isFleeing) {
      unit.speedRemaining = unit.turnSpeed = Math.floor(unit.speed / 2);
      return;
    }
    if (unit.stunned) { // beaten in a duel: loses the movement of its next turn
      unit.stunned = false;
      unit.speedRemaining = unit.turnSpeed = 0;
      return;
    }
    const stance = unit.isGeneral ? {} : this._getStanceMods(unit);
    // at least 1: a slow unit resting must still be able to leave its stance;
    // the hex the unit starts on does not change its speed: terrain is paid step by step, on entering each hex
    let speed = Math.max(unit.speed > 0 ? 1 : 0, unit.speed + (stance.vitesse || 0));
    if (this.isNight() && speed > 0) speed = Math.max(1, speed - RULES.night.speedMalus);
    const ab = this.ability(unit);
    if (ab && ab.type === 'speed_free' && !this._enemyAdjacent(unit)) speed += ab.value;
    unit.speedRemaining = unit.turnSpeed = speed;
  }

  _applyTurnRegen(unit) {
    if (unit.q === null) return;
    const stance = unit.isGeneral ? {} : this._getStanceMods(unit);
    const terrain = this._getTerrainMods(unit.q, unit.r);
    const rest = (!unit.isGeneral && this.isNight() && RULES.night.restStances[unit.stance]) || {};
    const ar = (stance.armure_tour || 0) + (terrain.armure_tour || 0) + (rest.armure_tour || 0);
    const mr = (stance.moral_tour || 0) + (terrain.moral_tour || 0) + (rest.moral_tour || 0);
    const vr = (stance.vitalite_tour || 0) + (terrain.vitalite_tour || 0) + (rest.vitalite_tour || 0);
    if (ar !== 0) unit.armor = Math.max(0, Math.min(unit.maxArmor || unit.armor, unit.armor + ar));
    if (mr !== 0 && !unit.isGeneral) unit.morale = Math.min(unit.maxMorale, unit.morale + mr); // morale may be negative
    if (vr !== 0) unit.vitality = Math.max(0, Math.min(unit.maxVitality, unit.vitality + vr));
    const ab = this.ability(unit);
    if (ab && ab.type === 'moral_near_general' && !unit.isFleeing) {
      const owner = this.getPlayer(unit.playerId);
      const g = owner && owner.units.find(u => u.isGeneral);
      const gd = owner && GENERALS.find(x => x.id === owner.generalId);
      const radius = Math.floor((gd ? gd.charisma : 10) / (RULES.abilities.moral_near_general.charismaDivisor || 5));
      if (g && g.q !== null && hexDistance(g.q, g.r, unit.q, unit.r) <= radius) unit.morale = Math.min(unit.maxMorale, unit.morale + ab.value);
    }
  }

  // Called at the start of a player's turn to handle fleeing units
  _processFleeing(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return [];
    const fled = [];
    for (const unit of [...player.units]) {
      if (!unit.isFleeing || unit.q === null) continue;
      unit.march = null;
      // on the wall walk above a gate: first down into the passage when it is free
      if (unit.level) {
        if (!this.unitMap[hexKey(unit.q, unit.r)]) { this._vacate(unit); this._setPos(unit, unit.q, unit.r, 0); this._occupy(unit); }
        unit.speedRemaining = 0;
        unit.hasMoved = true;
        continue;
      }
      // Move away from the map center toward the nearest edge
      const c = this.mapCenter || { q: 0, r: 0 };
      const dist = hexDistance(c.q, c.r, unit.q, unit.r);
      if (dist === 0) {
        // At center, pick direction q+1
        const tq = unit.q + 1, tr = unit.r;
        if (this.hexMap[hexKey(tq, tr)]) {
          delete this.unitMap[hexKey(unit.q, unit.r)];
          unit.q = tq; unit.r = tr;
          this.unitMap[hexKey(tq, tr)] = unit;
        }
        continue;
      }
      const speed = unit.speedRemaining || unit.speed;
      const scale = (dist + speed) / dist;
      const targetQ = Math.round(c.q + (unit.q - c.q) * scale);
      const targetR = Math.round(c.r + (unit.r - c.r) * scale);
      if (this.hexMap[hexKey(targetQ, targetR)] && this.unitMap[hexKey(targetQ, targetR)]) {
        const away = [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]].map(([dq, dr]) => [unit.q + dq, unit.r + dr])
          .sort((a, b) => hexDistance(c.q, c.r, b[0], b[1]) - hexDistance(c.q, c.r, a[0], a[1]));
        for (const [nq, nr] of away) {
          const nk = hexKey(nq, nr);
          if (this.hexMap[nk] && !this.unitMap[nk]) {
            delete this.unitMap[hexKey(unit.q, unit.r)];
            unit.q = nq; unit.r = nr;
            this.unitMap[nk] = unit;
            break;
          }
        }
      } else if (!this.hexMap[hexKey(targetQ, targetR)]) {
        // Outside map - unit has fled
        player.units = player.units.filter(u => u.id !== unit.id);
        delete this.unitMap[hexKey(unit.q, unit.r)];
        fled.push({ unitId: unit.id, unitName: unit.name });
        if (this.stats?.units[unit.id]) this.stats.units[unit.id].fled = true;
        this._stat(unit, 'losses');
        if (unit.isGeneral) this._loseGeneral(player);
      } else {
        // Move toward edge
        delete this.unitMap[hexKey(unit.q, unit.r)];
        unit.q = targetQ; unit.r = targetR;
        this.unitMap[hexKey(targetQ, targetR)] = unit;
      }
      unit.speedRemaining = 0; // used up fleeing
      unit.hasMoved = true;
    }
    if (fled.length) this._record('fled', { units: fled.map(f => f.unitId) });
    return fled;
  }

  // arrival: the facing of a standing march, taken when the unit reaches its destination
  rotateFacing(playerId, unitId, facing, { arrival = false } = {}) {
    if (!Number.isInteger(facing) || facing < 0 || facing > 5) return { error: 'Orientation invalide.' };
    const player = this.getPlayer(playerId);
    const unit = player?.units.find(u => u.id === unitId);
    if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
    if (arrival) {
      if (!unit.march) return { error: 'Pas de marche en cours.' };
      unit.march.facing = facing;
      return { ok: true };
    }
    unit.facing = facing; // turning is free: it costs no speed
    this._record('facing', { u: unit.id, f: facing });
    return { ok: true };
  }

  changeStance(playerId, unitId, stanceId) {
    if (this.balance ? !Object.prototype.hasOwnProperty.call(this.balance.stances, stanceId) : !rules.hasStance(stanceId)) return { error: 'Posture invalide.' };
    const player = this.getPlayer(playerId);
    if (!player) return { error: 'Joueur introuvable.' };
    const unit = player.units.find(u => u.id === unitId);
    if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
    if (unit.isGeneral) return { error: 'Les généraux n\'ont pas de posture.' };
    if (unit.isFleeing) return { error: 'Unité en fuite.' };
    if (unit.speedRemaining <= 0) return { error: 'Plus de vitesse disponible pour changer de posture.' };
    if (unit.stance === stanceId) return { error: 'Déjà dans cette posture.' };
    unit.speedRemaining = Math.max(0, rules.snap(unit.speedRemaining - rules.RULES.simultaneous.stanceCost));
    unit.stance = stanceId;
    this._record('stance', { u: unit.id, s: stanceId });
    return { ok: true };
  }

  motivateUnit(playerId, generalId) {
    const player = this.getPlayer(playerId);
    if (!player) return { error: 'Joueur introuvable.' };
    const general = player.units.find(u => u.id === generalId && u.isGeneral);
    if (!general || general.q === null) return { error: 'Général introuvable.' };
    if (general.hasAttacked) return { error: 'Le général a déjà agi ce tour.' };

    const generalData = GENERALS.find(g => g.id === general.generalId);
    const charisma = generalData ? generalData.charisma : 10;
    const range = Math.floor(charisma / 5);
    const inRange = (u) => !u.isGeneral && u.q !== null && hexDistance(general.q, general.r, u.q, u.r) <= range;
    const targets = player.units.filter(inRange);
    const strays = this.players.filter(p => p.id !== playerId).flatMap(p => p.units.filter(u => inRange(u) && this.isLeaderless(u) && this.canSee(playerId, u)));
    targets.push(...strays);
    if (targets.length === 0) return { error: 'Aucune unité à portée.' };

    const d20 = Math.floor(this._random() * 20) + 1;
    const critSuccess = d20 === 1;
    const critFail = d20 === 20;
    const success = critSuccess || (!critFail && charisma >= d20);
    const moralGain = critSuccess ? null : success ? Math.max(1, charisma - d20) * 10 : 0;
    for (const t of targets) {
      if (critFail) {
        t.morale -= 20;
        if (t.morale < 0 && !t.isFleeing) { t.stance = 'marche'; t.isFleeing = true; }
      } else if (critSuccess) {
        t.morale = t.maxMorale;
        t.isFleeing = false;
      } else if (success) {
        t.morale = Math.min(t.maxMorale, t.morale + moralGain);
        if (t.isFleeing && t.morale >= 0) t.isFleeing = false;
      }
    }

    // Leaderless troops rallied by the general join his army
    const rallied = [];
    if (success) {
      for (const t of strays) {
        t.morale = Math.max(0, t.morale);
        t.isFleeing = false;
        t.speedRemaining = 0;
        t.hasMoved = true;
        t.hasAttacked = true;
        this._transferUnit(t, player);
        rallied.push(t.id);
      }
    }

    // Coût : toute la vitesse restante min 1
    const speedCost = Math.max(1, general.speedRemaining);
    general.speedRemaining = Math.max(0, general.speedRemaining - speedCost);
    general.hasAttacked = true;
    this._record('motivate', { u: general.id, success, count: targets.length, ...(rallied.length ? { rallied } : {}) });

    return { ok: true, generalId: general.id, success, critSuccess, critFail, charisma, d20, range, moralGain, count: targets.length, rallied: rallied.length };
  }

  // Attack from a distance in one action: walk to (q, r), then strike. Everything is checked before the unit moves,
  // so either both happen or nothing does (an ambush on the way still stops the unit before the attack).
  moveAndAttack(playerId, attackerId, targetId, q, r, route = null) {
    const player = this.getPlayer(playerId);
    const attacker = player?.units.find(u => u.id === attackerId);
    if (!attacker || attacker.q === null) return { error: 'Unité attaquante introuvable.' };
    if (attacker.hasAttacked) return { error: 'Cette unité a déjà attaqué ce tour.' };
    if (attacker.isFleeing) return { error: 'Unité en fuite.' };
    const target = this.findUnit(targetId);
    if (!target || target.playerId === playerId || target.q === null || !this.canSee(playerId, target)) return { error: 'Cible introuvable.' };
    if (!Number.isInteger(q) || !Number.isInteger(r) || !this.hexMap[hexKey(q, r)]) return { error: 'Case invalide.' };
    const lvl = Array.isArray(route) && route.length && Array.isArray(route[route.length - 1]) && route[route.length - 1][2] ? 1 : 0;
    if (q === attacker.q && r === attacker.r && lvl === (attacker.level ? 1 : 0)) return { move: null, attack: this.initiateCombat(playerId, attackerId, targetId) };
    if (!this.combatKind({ ...attacker, q, r, level: lvl }, target)) return { error: 'La cible ne serait pas à portée depuis cette case.' };
    const move = this.moveUnit(playerId, attackerId, q, r, route, { level: lvl });
    if (move.error) return move;
    if (move.ambush || attacker.q !== q || attacker.r !== r || (attacker.level ? 1 : 0) !== lvl) return { move, attack: null };
    return { move, attack: this.initiateCombat(playerId, attackerId, targetId) };
  }

  initiateCombat(playerId, attackerId, targetId) {
    const player = this.getPlayer(playerId);
    const attacker = player?.units.find(u => u.id === attackerId);
    if (!attacker || attacker.q === null) return { error: 'Unité attaquante introuvable.' };
    if (attacker.hasAttacked) return { error: 'Cette unité a déjà attaqué ce tour.' };
    if (attacker.isFleeing) return { error: 'Unité en fuite.' };
    attacker.march = null;

    let targetPlayer = null, target = null;
    for (const p of this.players) {
      if (p.id === playerId) continue;
      const u = p.units.find(u => u.id === targetId);
      if (u) { targetPlayer = p; target = u; break; }
    }
    if (!target || target.q === null || !this.canSee(playerId, target)) return { error: 'Cible introuvable.' };
    if (this.areAllies(playerId, targetPlayer.id)) return { error: 'Impossible d\'attaquer un allié.' };

    const dist = hexDistance(attacker.q, attacker.r, target.q, target.r);
    const effectiveRange = rules.attackRange(attacker.range, this.unitHeight(attacker), this.unitHeight(target));
    const kind = this.combatKind(attacker, target);
    if (!kind) {
      if (dist === 0) return { error: 'Impossible de frapper une unité juste au-dessus ou en dessous.' };
      if (dist === 1) return { error: 'Pas d\'accès direct à cette unité sur le mur : seulement des tirs.' };
      return { error: `Cible hors de portée (distance: ${dist}, portée: ${effectiveRange}).` };
    }

    // Deduct speed (all remaining, min 1 — cavalier léger: a fixed cost, it may move again afterwards)
    const abA = this.ability(attacker);
    const speedCost = abA && abA.type === 'speed_free' && RULES.abilities.speed_free.attackCost ? RULES.abilities.speed_free.attackCost : Math.max(1, attacker.speedRemaining);
    attacker.speedRemaining = Math.max(0, rules.snap(attacker.speedRemaining - speedCost));
    attacker.hasAttacked = true;
    this._reveal(attacker);

    // General against general in melee: a duel, resolved without a defense choice
    const isRanged = kind === 'ranged';
    const duel = !!(attacker.isGeneral && target.isGeneral && !isRanged);
    const attackId = `atk_${require('crypto').randomBytes(8).toString('hex')}`;
    this.pendingAttacks[attackId] = {
      attackerPlayerId: playerId, attackerId, targetPlayerId: targetPlayer.id, targetId, dist: isRanged ? Math.max(2, dist) : dist,
      attackerName: attacker.name, targetName: target.name,
      attackerQ: attacker.q, attackerR: attacker.r, targetQ: target.q, targetR: target.r,
      isRanged, targetTypeId: target.typeId, attackerTypeId: attacker.typeId, duel,
    };

    return { pending: true, attackId, duel, targetPlayerId: targetPlayer.id, attackerName: attacker.name, targetName: target.name, targetQ: target.q, targetR: target.r, isRanged, targetTypeId: target.typeId, attackerTypeId: attacker.typeId };
  }

  resolveAttack(attackId, defenseChoice) {
    const pending = this.pendingAttacks[attackId];
    if (!pending) return { error: 'Attaque introuvable.' };
    delete this.pendingAttacks[attackId];

    const { attackerPlayerId, attackerId, targetPlayerId, targetId, dist } = pending;
    const attackerPlayer = this.getPlayer(attackerPlayerId);
    const targetPlayer = this.getPlayer(targetPlayerId);
    if (!attackerPlayer || !targetPlayer) return { error: 'Joueur disparu.' };
    const attacker = attackerPlayer.units.find(u => u.id === attackerId);
    const target = targetPlayer.units.find(u => u.id === targetId);
    if (!attacker || !target) return { error: 'Unité disparue.' };

    const isCac = dist <= 1;
    if (pending.duel) return this._resolveDuel(attacker, target, attackerPlayer, targetPlayer);

    if (isCac) {
      attacker.facing = hexFacing(attacker.q, attacker.r, target.q, target.r);
    } else {
      attacker.facing = hexFacingRanged(attacker.q, attacker.r, target.q, target.r);
    }
    if (defenseChoice === 'counter' || defenseChoice === 'absorb') {
      target.facing = hexFacing(target.q, target.r, attacker.q, attacker.r);
      if (isCac) this._reveal(target);
    }

    const result = this._resolveCombat(attacker, target, isCac, defenseChoice);
    const combatLog = this._applyCombat(attacker, target, isCac, defenseChoice, result, attackerPlayer, targetPlayer);
    // Cavalier léger: may move again after its attack
    const abA = this.ability(attacker);
    if (attacker.vitality > 0 && abA && abA.type === 'speed_free') attacker.hasMoved = false;
    return { ok: true, combatLog, trample: [] };
  }

  // Damage preview for an attack in the current configuration (stances, angle, terrain, height, night, effects),
  // from (fromQ, fromR) when the attacker walks there first, with an optional planned stance. Sampled with a fixed
  // seed: { kind, choice, dmg, morale, counter, counterMorale, kill, rout } where each value is { min, avg, max }
  previewAttack(playerId, attackerId, targetId, fromQ = null, fromR = null, stance = null, fromLevel = 0) {
    const attacker = this.findUnit(attackerId);
    const target = this.findUnit(targetId);
    if (!attacker || !target || attacker.playerId !== playerId || attacker.q === null) return { error: 'Unité introuvable.' };
    if (this.areAllies(playerId, target.playerId) || !this.canSee(playerId, target)) return { error: 'Cible invisible.' };
    const q = fromQ ?? attacker.q, r = fromR ?? attacker.r;
    if (!this.hexMap[hexKey(q, r)]) return { error: 'Case invalide.' };
    const a = { ...attacker, q, r };
    if (fromQ != null) { if (fromLevel) a.level = 1; else delete a.level; }
    if (typeof stance === 'string' && !attacker.isGeneral && rules.hasStance(stance)) a.stance = stance;
    const kind = this.combatKind(a, target);
    if (!kind) return { error: 'Hors d\'atteinte.' };
    const isCac = kind === 'melee';
    if (isCac && attacker.isGeneral && target.isGeneral) return { ok: true, kind: 'duel' };
    const sim = this.mode === 'simultaneous';
    const S = RULES.simultaneous;
    const wanted = !isCac ? 'absorb' : sim ? (target.isGeneral ? 'counter' : (S.stanceReaction[target.stance] || 'rien')) : 'counter';
    const choice = this.effectiveDefense(a, target, isCac, wanted);
    const t = { ...target };
    if (choice === 'counter' || choice === 'absorb') t.facing = hexFacing(t.q, t.r, a.q, a.r);
    let seed = 0x9e3779b9;
    const prevRng = this._rng;
    this._rng = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    const N = 400;
    const acc = { dmg: [], morale: [], counter: [], counterMorale: [] };
    let kills = 0, routs = 0;
    try {
      for (let i = 0; i < N; i++) {
        const res = this._resolveCombat(a, t, isCac, choice);
        acc.dmg.push(res.dmgReceived); acc.morale.push(res.moralDmg);
        acc.counter.push(res.counterDmgReceived); acc.counterMorale.push(res.counterMoralDmg);
        if (res.dmgReceived >= target.vitality) kills++;
        else if (!target.isGeneral && target.morale - res.moralDmg < 0) routs++;
      }
    } finally { this._rng = prevRng; }
    const stat = (xs) => ({ min: Math.min(...xs), avg: Math.round(xs.reduce((s, x) => s + x, 0) / xs.length * 10) / 10, max: Math.max(...xs) });
    return {
      ok: true, kind: isCac ? 'melee' : 'ranged', choice,
      dmg: stat(acc.dmg), morale: stat(acc.morale), counter: stat(acc.counter), counterMorale: stat(acc.counterMorale),
      kill: Math.round(kills / N * 100), rout: Math.round(routs / N * 100),
    };
  }

  // Applies a computed combat result (damage, morale, rout, stats, deaths, replay); returns the combat log
  _applyCombat(attacker, target, isCac, defenseChoice, result, attackerPlayer, targetPlayer) {
    const attackerId = attacker.id, targetId = target.id;
    const tVitBefore = target.vitality, aVitBefore = attacker.vitality;

    // Apply to target
    target.vitality = Math.max(0, target.vitality - result.dmgReceived);
    target.armor = Math.max(0, target.armor - 1);
    if (!target.isGeneral) {
      target.morale -= result.moralDmg; // morale may go negative: below zero the unit flees
      if (target.morale < 0 && !target.isFleeing) { target.stance = 'marche'; target.isFleeing = true; }
    }

    // Apply to attacker (counter-attack)
    if (result.counterDmgReceived > 0) {
      attacker.vitality = Math.max(0, attacker.vitality - result.counterDmgReceived);
      attacker.armor = Math.max(0, attacker.armor - 1);
    }
    if (result.counterMoralDmg > 0 && !attacker.isGeneral) {
      attacker.morale -= result.counterMoralDmg;
      if (attacker.morale < 0 && !attacker.isFleeing) { attacker.stance = 'marche'; attacker.isFleeing = true; }
    }
    const bonuses = [...(result.bonuses || [])];
    // Soldats: after their attack, an enemy under the threshold is executed (never a general)
    const abA = this.ability(attacker);
    if (abA && abA.type === 'execute_low_hp' && !target.isGeneral && target.vitality > 0 && target.vitality < target.maxVitality * abA.value / 100) {
      target.vitality = 0;
      bonuses.push({ side: 'attacker', type: 'execute_low_hp', text: 'Soldats : unité exécutée' });
    }
    // Cavalier lourd: part of the morale damage also hits the enemy units next to its target
    if (abA && abA.type === 'charge_bonus' && result.moralDmg > 0) {
      const spill = Math.floor(result.moralDmg * abA.value / 100);
      let hit = 0;
      if (spill > 0) {
        for (const [dq, dr] of [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]]) {
          const adj = this.unitMap[hexKey(target.q + dq, target.r + dr)];
          if (!adj || adj === target || adj.isGeneral || this.areAllies(attacker.playerId, adj.playerId)) continue;
          adj.morale -= spill;
          if (adj.morale < 0 && !adj.isFleeing) { adj.stance = 'marche'; adj.isFleeing = true; }
          hit++;
        }
      }
      if (hit) bonuses.push({ side: 'attacker', type: 'charge_bonus', text: `Cavalier lourd : −${spill} moral à ${hit} unité${hit > 1 ? 's' : ''} voisine${hit > 1 ? 's' : ''}` });
    }
    attacker.damageDealt = (attacker.damageDealt || 0) + Math.max(0, tVitBefore - target.vitality);
    if (result.counterDmgReceived > 0) target.damageDealt = (target.damageDealt || 0) + Math.max(0, aVitBefore - attacker.vitality);

    const combatLog = {
      attackerId, targetId, ranged: !isCac,
      attackerName: attacker.name, targetName: target.name,
      attackerPlayerId: attackerPlayer.id, targetPlayerId: targetPlayer.id, defenderPlayerId: targetPlayer.id,
      turn: this.turn, manche: this.manche,
      attackerStance: attacker.isGeneral ? undefined : attacker.stance, targetStance: target.isGeneral ? undefined : target.stance,
      defenseChoice,
      hit: result.hit, dmgReceived: result.dmgReceived,
      moralDmg: result.moralDmg,
      defenseSuccess: result.defenseSuccess,
      counterDmgReceived: result.counterDmgReceived, counterMoralDmg: result.counterMoralDmg,
      targetVitalityLeft: target.vitality, targetMoraleLeft: target.morale,
      attackerVitalityLeft: attacker.vitality,
      bonuses: bonuses.length ? bonuses : undefined,
      breakdown: result.breakdown,
    };

    const dealt = tVitBefore - target.vitality, countered = aVitBefore - attacker.vitality;
    this._stat(attacker, 'damageDealt', dealt);
    this._stat(target, 'damageTaken', dealt);
    this._stat(attacker, 'moraleDealt', result.moralDmg);
    if (countered > 0) {
      this._stat(target, 'damageDealt', countered);
      this._stat(attacker, 'damageTaken', countered);
    }
    this._removeDead(combatLog, attacker, target, attackerPlayer, targetPlayer);
    const { breakdown, ...logged } = combatLog;
    this._record('combat', { log: logged });
    return combatLog;
  }

  _removeDead(combatLog, attacker, target, attackerPlayer, targetPlayer) {
    if (target.vitality <= 0) {
      combatLog.targetKilled = true;
      this._stat(attacker, 'kills');
      this._stat(target, 'losses');
      targetPlayer.units = targetPlayer.units.filter(u => u.id !== target.id);
      this._vacate(target);
      if (target.isGeneral) { combatLog.generalKilled = true; combatLog.eliminatedPlayer = targetPlayer.name; this._loseGeneral(targetPlayer); }
    }
    if (attacker.vitality <= 0) {
      combatLog.attackerKilled = true;
      this._stat(target, 'kills');
      this._stat(attacker, 'losses');
      attackerPlayer.units = attackerPlayer.units.filter(u => u.id !== attacker.id);
      this._vacate(attacker);
      if (attacker.isGeneral) { combatLog.generalKilled = true; combatLog.eliminatedPlayer = attackerPlayer.name; this._loseGeneral(attackerPlayer); }
    }
  }

  // ---- general duel ----
  // A few exchanges: each one, both roll d20 + Force; the higher strikes for power + margin - armor x factor.
  // The winner (most exchanges, then most damage) shakes the loser's army; death only if the vitality reaches 0.
  _resolveDuel(attacker, target, attackerPlayer, targetPlayer) {
    const D = RULES.duel;
    attacker.facing = hexFacing(attacker.q, attacker.r, target.q, target.r);
    target.facing = hexFacing(target.q, target.r, attacker.q, attacker.r);
    this._reveal(target);
    const rounds = [];
    const won = { [attacker.id]: 0, [target.id]: 0 };
    const dealt = { [attacker.id]: 0, [target.id]: 0 };
    for (let i = 0; i < D.maxRounds && attacker.vitality > 0 && target.vitality > 0; i++) {
      const aD = Math.floor(this._random() * D.die) + 1, tD = Math.floor(this._random() * D.die) + 1;
      const aRoll = attacker.force + aD, tRoll = target.force + tD;
      if (aRoll === tRoll) { rounds.push({ attacker: null, dmg: 0, attackerRoll: aRoll, defenderRoll: tRoll, attackerD20: aD, defenderD20: tD }); continue; }
      const striker = aRoll > tRoll ? attacker : target;
      const victim = striker === attacker ? target : attacker;
      const margin = Math.abs(aRoll - tRoll);
      const armor = Math.max(0, victim.armor - this._effectValue('armor_reduction', victim.playerId));
      const dmg = Math.min(victim.vitality, Math.max(1, Math.round(striker.power + margin - armor * D.armorFactor)));
      victim.vitality -= dmg;
      won[striker.id]++;
      dealt[striker.id] += dmg;
      rounds.push({ attacker: striker.id, dmg, attackerRoll: aRoll, defenderRoll: tRoll, attackerD20: aD, defenderD20: tD });
    }
    let winner = null;
    if (target.vitality <= 0) winner = attacker;
    else if (attacker.vitality <= 0) winner = target;
    else if (won[attacker.id] !== won[target.id]) winner = won[attacker.id] > won[target.id] ? attacker : target;
    else if (dealt[attacker.id] !== dealt[target.id]) winner = dealt[attacker.id] > dealt[target.id] ? attacker : target;
    const loser = winner ? (winner === attacker ? target : attacker) : null;
    const duel = { attackerId: attacker.id, defenderId: target.id, rounds, winnerId: winner ? winner.id : null, loserId: loser ? loser.id : null, moraleShock: 0, stunned: false };
    if (winner) {
      const winP = this.getPlayer(winner.playerId), loseP = this.getPlayer(loser.playerId);
      this.stats && this.stats.players[winP.id] && this.stats.players[winP.id].duelsWon++;
      this.stats && this.stats.players[loseP.id] && this.stats.players[loseP.id].duelsLost++;
      if (loser.vitality > 0) {
        duel.moraleShock = D.loserMoraleShock;
        for (const u of loseP.units) {
          if (u.isGeneral || u.q === null) continue;
          u.morale -= Math.round(u.maxMorale * D.loserMoraleShock);
          if (u.morale < 0 && !u.isFleeing) { u.stance = 'marche'; u.isFleeing = true; }
        }
        loser.stunned = true;
        duel.stunned = true;
      }
      for (const u of winP.units) {
        if (u.isGeneral || u.q === null || hexDistance(u.q, u.r, winner.q, winner.r) > D.boostRadius) continue;
        u.morale = Math.min(u.maxMorale, u.morale + Math.round(u.maxMorale * D.winnerMoraleBoost));
      }
    }
    this._stat(attacker, 'damageDealt', dealt[attacker.id]);
    this._stat(target, 'damageTaken', dealt[attacker.id]);
    this._stat(target, 'damageDealt', dealt[target.id]);
    this._stat(attacker, 'damageTaken', dealt[target.id]);
    const combatLog = {
      attackerId: attacker.id, targetId: target.id, ranged: false,
      attackerName: attacker.name, targetName: target.name,
      defenseChoice: 'duel', duel,
      hit: dealt[attacker.id] > 0, attackTotal: null, attackD20: null,
      dmgInflicted: dealt[attacker.id], armorAbsorb: 0, dmgReceived: dealt[attacker.id], moralDmg: 0,
      defenseRoll: null, defenseSuccess: dealt[target.id] > 0,
      counterDmgReceived: dealt[target.id], counterMoralDmg: 0,
      targetVitalityLeft: Math.max(0, target.vitality), targetMoraleLeft: null,
      attackerVitalityLeft: Math.max(0, attacker.vitality),
    };
    this._removeDead(combatLog, attacker, target, attackerPlayer, targetPlayer);
    this._record('combat', { log: combatLog });
    return { ok: true, combatLog };
  }

  _effectValue(type, playerId) {
    return this.activeEffects.filter(e => e.type === type && e.targetPlayerId === playerId).reduce((s, e) => s + (e.value || 0), 0);
  }

  _getSegmentDef(q1, r1, q2, r2) {
    const edgeK = segmentEdgeKey(q1, r1, q2, r2);
    const segType = this.segmentData[edgeK];
    return segType ? (this._segments()[segType] || null) : null;
  }

  // Combat resolution (RULES.combat). NGO = vitality / 5 dice; each d20 <= the effective attack is a success;
  // damage = successes × power × armour ratio (1 - AR / (AR + 100), AR = defender NGO × armour); morale = successes × intimidation.
  // Generals: (Force - d20 + 80) × Power / 5 × ratio / 2 and (Charisma - d20 + 80) × Intimidation / 100.
  // Angle of attack (defender stance + facing), courage, segments, night, effects, abilities.
  // extra (simultaneous mode): { attack, power } added to the attacker (charge bonus / malus)
  // The response actually applied: against a shot only a phalange may absorb (a counter becomes absorb), and never against archers
  effectiveDefense(attacker, target, isCac, choice) {
    if (isCac) return choice;
    const ab = this.ability(target);
    const canAbsorb = !!ab && ab.type === 'defend_ranged' && !RULES.combat.archerTypes.includes(attacker.typeId);
    return canAbsorb && (choice === 'absorb' || choice === 'counter') ? 'absorb' : 'rien';
  }

  _resolveCombat(attacker, target, isCac, defenseChoice, extra = null) {
    const C = RULES.combat;
    const type = isCac ? 'cac' : 'tir';
    const stA = attacker.isGeneral ? {} : this._getStanceMods(attacker);
    const stD = target.isGeneral ? {} : this._getStanceMods(target);
    const plain = () => this._terrains().plain;
    const tA = attacker.level ? plain() : this._getTerrainMods(attacker.q, attacker.r);
    const tD = target.level ? plain() : this._getTerrainMods(target.q, target.r);
    const segDef = isCac && !attacker.level && !target.level ? this._getSegmentDef(attacker.q, attacker.r, target.q, target.r) : null;
    const seg = (k) => (segDef ? (segDef[k] || 0) : 0);
    const hA = this.unitHeight(attacker);
    const hD = this.unitHeight(target);
    const heightDiff = hA - hD;
    const nightMod = this.isNight() ? (RULES.night.attackMod[type] || 0) : 0;
    const powerA = this._effectValue('power_boost', attacker.playerId);
    const powerD = this._effectValue('power_boost', target.playerId);
    const armorRedA = this._effectValue('armor_reduction', attacker.playerId);
    const armorRedD = this._effectValue('armor_reduction', target.playerId);
    const extraAttack = extra ? (extra.attack || 0) : 0;
    const extraPower = extra ? (extra.power || 0) : 0;

    // Unit abilities: lanciers vs horses / chariots, phalange and lanciers against shots
    const abA = this.ability(attacker), abD = this.ability(target);
    const antiCav = RULES.abilities.antiCavalryCategories;
    const bonuses = [];
    const lancierBonus = abA && abA.type === 'anti_cavalry' && antiCav.includes(target.category) ? abA.value : 0;
    const lancierBonusDef = abD && abD.type === 'anti_cavalry' && antiCav.includes(attacker.category) ? abD.value : 0;
    const phalangeBonus = !isCac && abD && abD.type === 'defend_ranged' ? abD.value : 0;
    const lancierRangedBonus = !isCac && abD && abD.type === 'anti_cavalry' ? (RULES.abilities.anti_cavalry.rangedArmor || 0) : 0;
    if (lancierBonus) bonuses.push({ side: 'attacker', type: 'anti_cavalry', text: `Lanciers : +${lancierBonus} puissance contre la cavalerie` });
    if (phalangeBonus) bonuses.push({ side: 'target', type: 'defend_ranged', text: `Phalange : +${phalangeBonus} armure contre les tirs` });
    if (lancierRangedBonus) bonuses.push({ side: 'target', type: 'anti_cavalry', text: `Lanciers : +${lancierRangedBonus} armure contre les tirs` });

    // Angle of attack, from the defender's point of view (its stance and facing)
    const attackerDir = hexFacing(target.q, target.r, attacker.q, attacker.r);
    const angleOffset = (attackerDir - (target.facing || 0) + 6) % 6;
    const angleTable = C.angleMods[target.stance] || C.angleMods.combat;
    const angleMod = target.isGeneral ? 0 : (angleTable[angleOffset] || 0);
    const angleName = angleMod >= 4 ? 'dos' : angleMod >= 2 ? 'flanc' : null;
    if (angleName) bonuses.push({ side: 'attacker', type: 'angle', text: angleName === 'dos' ? `Attaque de dos : +${angleMod}` : `Attaque de flanc : +${angleMod}` });

    const NGOAtt = Math.max(1, Math.floor(attacker.vitality / C.diceDivisor));
    const NGODef = Math.max(1, Math.floor(target.vitality / C.diceDivisor));
    const ratio = (ar) => 1 - ar / (ar + C.armorK);
    const G = C.general;

    // Attack
    const attackBase = attacker.isGeneral ? attacker.force : attacker.attack;
    const attackEff = attackBase + extraAttack
      + (stA[`attack_${type}`] || 0) + (tA[`attack_${type}`] || 0) + seg(`attack_${type}`)
      - (stD[`esquive_${type}`] || 0) - (tD[`esquive_${type}`] || 0)
      + heightDiff + angleMod + nightMod;
    let attReussite = 0, generalD20 = null, generalAttValue = null;
    if (attacker.isGeneral) {
      generalD20 = Math.floor(this._random() * 20) + 1;
      generalAttValue = attacker.force - generalD20 + G.base;
    } else {
      for (let i = 0; i < NGOAtt; i++) if (Math.floor(this._random() * 20) + 1 <= attackEff) attReussite++;
    }
    const hit = attacker.isGeneral ? true : attReussite > 0;

    // Defender armour ratio (the angle lowers the defender's armour)
    const effectiveArmorDef = Math.max(0, target.armor + (stD.armure || 0) + (tD.armure || 0) + phalangeBonus + lancierRangedBonus + seg(`defense_armure_${type}`) - angleMod - armorRedD);
    const ARDef = NGODef * effectiveArmorDef;
    const ratARDef = ratio(ARDef);

    // Damage
    const effectivePowerAtt = Math.max(1, attacker.power + powerA + extraPower + (stA[`puissance_${type}`] || 0) + (tA[`puissance_${type}`] || 0) + seg(`puissance_${type}`) + lancierBonus + angleMod);
    let degatsUnitaire = effectivePowerAtt * ratARDef;
    let dmgReceived;
    if (attacker.isGeneral) {
      dmgReceived = Math.round(generalAttValue * (attacker.power + powerA) / G.powerDivisor * ratARDef / G.damageDivisor);
      degatsUnitaire = (attacker.power + powerA) / G.powerDivisor * ratARDef / G.damageDivisor;
    } else {
      dmgReceived = Math.round(attReussite * degatsUnitaire);
    }

    // Morale damage (the defender's courage lowers the intimidation)
    const effectiveIntimidation = attacker.intimidation + (stA[`intimidation_${type}`] || 0) + (tA[`intimidation_${type}`] || 0) + seg(`intimidation_${type}`)
      - (stD[`courage_${type}`] || 0) - (tD[`courage_${type}`] || 0) + angleMod;
    let moralDmg;
    if (attacker.isGeneral) moralDmg = Math.max(0, Math.round((attacker.charisma - generalD20 + G.base) * effectiveIntimidation / G.moraleDivisor));
    else moralDmg = Math.max(0, attReussite * effectiveIntimidation);

    // Defence — against a shot only a phalange may absorb, and never against archers
    defenseChoice = this.effectiveDefense(attacker, target, isCac, defenseChoice);
    const defends = defenseChoice === 'counter' || defenseChoice === 'absorb';
    const isAbsorb = defenseChoice === 'absorb';
    let defReussite = 0, defenseSuccess = false, counterDmgReceived = 0, counterMoralDmg = 0;
    let defBase = null, defEff = null, effectiveArmorAtt = null, ARAtt = null, ratARAtt = null, effectivePowerDef = null, counterIntimidation = null;
    let generalD20Def = null, generalAttValueDef = null;
    if (defends) {
      defBase = target.isGeneral ? target.force : target.defense;
      defEff = defBase
        + (stD[`defense_${type}`] || 0) + (tD[`defense_${type}`] || 0) + seg(`defense_${type}`)
        - (stA[`precision_${type}`] || 0) - (tA[`precision_${type}`] || 0)
        - heightDiff - angleMod;
      effectiveArmorAtt = Math.max(0, attacker.armor + (stA.armure || 0) + (tA.armure || 0) + seg(`armure_${type}`) + angleMod - armorRedA);
      ARAtt = NGOAtt * effectiveArmorAtt;
      ratARAtt = ratio(ARAtt);
      counterIntimidation = target.intimidation + (stD[`intimidation_${type}`] || 0) + (tD[`intimidation_${type}`] || 0) + seg(`defense_intimidation_${type}`)
        - (stA[`courage_${type}`] || 0) - (tA[`courage_${type}`] || 0) - angleMod;
      effectivePowerDef = Math.max(1, target.power + powerD + (stD[`puissance_${type}`] || 0) + (tD[`puissance_${type}`] || 0) + seg(`defense_puissance_${type}`) + lancierBonusDef - angleMod);
      if (lancierBonusDef) bonuses.push({ side: 'target', type: 'anti_cavalry', text: `Lanciers : +${lancierBonusDef} puissance contre la cavalerie` });
      if (target.isGeneral) {
        generalD20Def = Math.floor(this._random() * 20) + 1;
        generalAttValueDef = target.force - generalD20Def + G.base;
        defenseSuccess = true;
        counterDmgReceived = Math.round(generalAttValueDef * (target.power + powerD) / G.powerDivisor * ratARAtt / (G.damageDivisor * (isAbsorb ? 2 : 1)));
        const rawCounterMoral = Math.round((target.charisma - generalD20Def + G.base) * counterIntimidation / G.moraleDivisor);
        counterMoralDmg = Math.max(0, isAbsorb ? Math.round(rawCounterMoral / 2) : rawCounterMoral);
      } else {
        for (let i = 0; i < NGODef; i++) if (Math.floor(this._random() * 20) + 1 <= defEff) defReussite++;
        defenseSuccess = defReussite > 0;
        counterDmgReceived = Math.round(defReussite * effectivePowerDef * ratARAtt / (isAbsorb ? 2 : 1));
        counterMoralDmg = Math.max(0, isAbsorb ? Math.round(defReussite * counterIntimidation / 2) : defReussite * counterIntimidation);
      }
      if (!isCac) { counterDmgReceived = 0; counterMoralDmg = 0; }
      if (isAbsorb) {
        dmgReceived = Math.ceil(dmgReceived / 2);
        moralDmg = Math.ceil(moralDmg / 2);
      }
    }

    const breakdown = {
      NGOAtt, NGODef,
      attackBase, attackEff, attReussite,
      generalD20, generalAttValue, generalD20Def, generalAttValueDef,
      modAngle: angleMod || null, angleName,
      modAtkStance: (stA[`attack_${type}`] || 0) + seg(`attack_${type}`),
      modAtkTerrain: (tA[`attack_${type}`] || 0),
      modEsquive: -((stD[`esquive_${type}`] || 0) + (tD[`esquive_${type}`] || 0)),
      modHauteur: heightDiff, modNuit: nightMod || null, extraAttack, extraPower,
      effectiveArmorDef, ARDef, baseArmorDef: target.armor,
      modArmorDefAngle: angleMod ? -angleMod : null,
      modArmorDefStance: (stD.armure || 0),
      phalangeBonus, lancierRangedBonus,
      modArmorDefTerrain: (tD.armure || 0),
      ratARDef: Math.round(ratARDef * 1000) / 1000,
      effectivePowerAtt, basePowerAtt: attacker.power, lancierBonus,
      modPwrAtt: (stA[`puissance_${type}`] || 0) + (tA[`puissance_${type}`] || 0) + seg(`puissance_${type}`),
      degatsUnitaire: Math.round(degatsUnitaire * 100) / 100,
      dmgReceived,
      defBase, defEff, defReussite: defends ? defReussite : null,
      modDefAngle: defends ? (angleMod ? -angleMod : null) : null,
      modDefStance: defends ? ((stD[`defense_${type}`] || 0) + seg(`defense_${type}`)) : null,
      modDefTerrain: defends ? (tD[`defense_${type}`] || 0) : null,
      modPrecision: defends ? -((stA[`precision_${type}`] || 0) + (tA[`precision_${type}`] || 0)) : null,
      modHauteurDef: defends ? -heightDiff : null,
      effectivePowerDef, basePowerDef: target.power,
      lancierBonusDef: defends ? lancierBonusDef : null,
      modPwrDef: defends ? ((stD[`puissance_${type}`] || 0) + (tD[`puissance_${type}`] || 0) + seg(`defense_puissance_${type}`)) : null,
      effectiveArmorAtt, baseArmorAtt: attacker.armor,
      modArmorAttStance: defends ? (stA.armure || 0) : null,
      modArmorAttTerrain: defends ? (tA.armure || 0) : null,
      ARAtt,
      ratARAtt: ratARAtt !== null ? Math.round(ratARAtt * 1000) / 1000 : null,
      counterDmgReceived, counterMoralDmg,
      effectiveIntimidation,
      modIntimAtt: (stA[`intimidation_${type}`] || 0) + (tA[`intimidation_${type}`] || 0),
      modCourageDef: -((stD[`courage_${type}`] || 0) + (tD[`courage_${type}`] || 0)),
      counterIntimidation,
      modIntimDef: defends ? ((stD[`intimidation_${type}`] || 0) + (tD[`intimidation_${type}`] || 0)) : null,
      modCourageAtt: defends ? -((stA[`courage_${type}`] || 0) + (tA[`courage_${type}`] || 0)) : null,
      moralDmg,
      attackerCharisma: attacker.isGeneral ? attacker.charisma : null,
      defenderCharisma: target.isGeneral ? target.charisma : null,
      defenseChoice,
      attackerStance: attacker.stance,
      defenderStance: target.stance,
      attackerTerrain: this.terrainData[hexKey(attacker.q, attacker.r)] || 'plain',
      defenderTerrain: this.terrainData[hexKey(target.q, target.r)] || 'plain',
      segment: segDef ? segDef.name : null,
    };

    return { hit, dmgReceived, moralDmg, defenseSuccess, counterDmgReceived, counterMoralDmg, breakdown, bonuses };
  }

  useGeneralAbility(playerId, targetHex, targetId) {
    const player = this.getPlayer(playerId);
    if (!player) return { error: 'Joueur introuvable.' };
    const general = GENERALS.find(g => g.id === player.generalId);
    const generalUnit = player.units.find(u => u.isGeneral);

    if (!general) return { error: 'Général introuvable.' };
    if (!generalUnit) return { error: 'Unité général introuvable.' };
    const ability = generalAbility(general);
    if (!ability) return { error: 'Ce général n\'a pas de capacité active.' };
    if (generalUnit.hasUsedAbility) return { error: 'Capacité déjà utilisée ce tour.' };
    if (generalUnit.abilityCooldown > 0) return { error: `Capacité en recharge (${generalUnit.abilityCooldown} tours restants).` };

    const combatLog = { abilityUsed: ability.name, generalId: general.id, unitId: generalUnit.id, playerId, effects: [] };

    switch (general.id) {
      case 'ou_ki': {
        this.activeEffects.push({ type: 'power_boost', targetPlayerId: playerId, turnsLeft: 2, value: 2 });
        combatLog.effects.push('Puissance +2 pendant 2 tours');
        const myCount = player.units.length;
        for (const p of this.players) {
          if (p.id === playerId || p.isEliminated || this.areAllies(playerId, p.id)) continue;
          if (p.units.length < myCount) {
            for (const u of p.units) if (!u.isGeneral) { u.morale -= 1; if (u.morale < 0 && !u.isFleeing) { u.stance = 'marche'; u.isFleeing = true; } }
            combatLog.effects.push(`Moral de ${p.name} réduit de 1`);
          }
        }
        break;
      }
      case 'mou_bu': {
        const target = this.getPlayer(targetId);
        if (!targetId || targetId === playerId || !target || target.isEliminated || this.areAllies(playerId, targetId)) return { error: 'Choisissez une armée ennemie cible.' };
        this.activeEffects.push({ type: 'armor_reduction', targetPlayerId: targetId, turnsLeft: 2, value: 1 });
        combatLog.targetPlayerId = targetId;
        combatLog.effects.push(`Armure de l'armée de ${target.name} -1 pendant 2 tours`);
        break;
      }
      case 'ri_boku': {
        this.activeEffects.push({ type: 'reveal_hidden', targetPlayerId: playerId, turnsLeft: 1, value: 1 });
        combatLog.effects.push('Les unités ennemies en embuscade sont révélées jusqu\'au prochain tour');
        break;
      }
      default:
        return { error: 'Capacité sans effet implémenté.' };
    }

    generalUnit.hasUsedAbility = true;
    generalUnit.abilityCooldown = ability.cooldown;
    this._record('ability', { u: generalUnit.id, name: ability.name, effects: combatLog.effects });

    return { ok: true, combatLog };
  }

  _endGame(winnerId, reason) {
    if (this.phase === 'ended') return;
    this.winner = winnerId;
    this.endReason = reason;
    this.phase = 'ended';
    this.pendingAttacks = {};
    if (this.replay) replay.event(this.replay, this, 'end', { winnerId, reason }, true);
    if (this.replay) Object.assign(this.replay, { winnerId, reason });
    if (this.replay) replay.finish(this.replay, this);
  }

  _checkVictory() {
    const alivePlayers = this.players.filter(p => !p.isEliminated);
    if (alivePlayers.length <= 1) this._endGame(alivePlayers.length === 1 ? alivePlayers[0].id : null, 'elimination');
    else if (alivePlayers.every(p => this.areAllies(alivePlayers[0].id, p.id))) {
      this.winningFlag = alivePlayers[0].flag;
      this._endGame(alivePlayers[0].id, 'elimination');
    }
  }

  _dropObjectives(playerId) {
    for (const o of this.objectives) if (o.owner === playerId) o.owner = null;
  }

  // Highest score wins; tie -> most remaining vitality ratio; still tied -> draw
  // Capture mode: objectives and victory points; annihilation (default): generals only, optional turn limit
  isCapture() { return !!this.settings && this.settings.victoryMode === 'capture'; }

  // Turn limit in annihilation: the strongest army wins — gold value of the units left, in proportion to their
  // vitality (generals not counted), summed per side (siege sides, or allies in team mode); equal values = a draw
  _endByStrength(reason) {
    const alive = this.players.filter(p => !p.isEliminated);
    const value = (p) => p.units.reduce((s, u) => s + (u.isGeneral || u.q === null ? 0 : ((UNITS[u.typeId] || {}).cost || 0) * Math.max(0, u.vitality) / (u.maxVitality || 1)), 0);
    const groups = [];
    for (const p of alive) {
      const g = groups.find(x => this.areAllies(x.players[0].id, p.id));
      if (g) { g.players.push(p); g.value += value(p); } else groups.push({ players: [p], value: value(p) });
    }
    groups.sort((a, b) => b.value - a.value);
    const [best, next] = groups;
    const tie = !best || (next && Math.abs(best.value - next.value) < 1e-6);
    if (!tie && best.players.length > 1) this.winningFlag = best.players[0].flag;
    const lead = best && best.players.slice().sort((a, b) => value(b) - value(a))[0];
    this._endGame(tie ? null : lead.id, reason);
  }

  _endByPoints(reason) {
    const alive = this.players.filter(p => !p.isEliminated);
    const strength = (p) => p.units.reduce((s, u) => s + u.vitality / (u.maxVitality || 1), 0);
    const ranked = alive.slice().sort((a, b) => (this.scores[b.id] || 0) - (this.scores[a.id] || 0) || strength(b) - strength(a));
    const [best, next] = ranked;
    const tie = next && (this.scores[best.id] || 0) === (this.scores[next.id] || 0) && Math.abs(strength(best) - strength(next)) < 1e-9;
    this._endGame(best && !tie ? best.id : null, reason);
  }

  // Called by the turn controller when a player's turn ends: objective captures, end of reveals
  onPlayerTurnEnd(playerId) {
    const player = this.getPlayer(playerId);
    if (!player) return;
    // a charge needs momentum: a unit in Charge that has not moved this turn falls back to Combat
    for (const u of player.units) {
      if (u.q === null || u.isGeneral || u.isFleeing || u.stance !== 'charge' || u.hasMoved) continue;
      u.stance = 'combat';
      this._record('stance', { u: u.id, s: 'combat' });
    }
    for (const o of this.objectives) {
      const occ = this.unitMap[hexKey(o.q, o.r)];
      if (occ && occ.playerId === playerId && o.owner !== playerId) {
        const prev = o.owner;
        o.owner = playerId;
        if (this.stats?.players[playerId]) this.stats.players[playerId].captures++;
        this.emitEvent({ event: 'objective_captured', objectiveId: o.id, name: o.name, q: o.q, r: o.r, owner: playerId, previousOwner: prev });
        this._record('capture', { id: o.id, owner: playerId });
      }
    }
    for (const u of player.units) {
      if (u.revealedUntilRound != null && u.revealedUntilRound <= this.turn) u.revealedUntilRound = null;
    }
  }

  // Called by the turn controller after the round counter moved: objective points, nightfall, turn limits
  onRoundStart() {
    const before = this.isNight(this.turn - 1);
    for (const o of this.objectives) {
      const owner = o.owner && this.getPlayer(o.owner);
      if (owner && !owner.isEliminated) this.scores[o.owner] = (this.scores[o.owner] || 0) + o.points;
    }
    if (this.objectives.length) this._record('score', { scores: { ...this.scores } });
    if (before !== this.isNight()) this.emitEvent({ event: 'time_change', ...this.timeState() });
    const vp = this.settings.victoryPoints;
    if (this.isCapture() && vp > 0) {
      const reached = this.players.filter(p => !p.isEliminated && (this.scores[p.id] || 0) >= vp);
      if (reached.length) { this._endByPoints('points'); return; }
    }
    if (!this.isCapture() && this.settings.maxTurns > 0 && this.turn > this.settings.maxTurns) { this._endByStrength('max_turns'); return; }
    this._snapshotForSpectators();
  }

  // Units of the player that can still do something this turn (move, rotate, change stance, attack, motivate, ability)
  // strict: only units that can still move, attack or use an action (the end-turn warning);
  // otherwise any remaining speed counts, since it can still pay for a stance change or a pivot (automatic end of turn)
  unitsAbleToAct(playerId, strict = false) {
    const player = this.getPlayer(playerId);
    if (!player || player.isEliminated) return [];
    const out = [];
    let vis = null;
    for (const u of player.units) {
      if (u.q === null || u.isFleeing) continue;
      if (u.speedRemaining > 0) {
        if (!strict) { out.push(u.id); continue; }
        vis = vis || this.getVisibleHexes(playerId);
        if (this._canStepSomewhere(playerId, u, vis) || this._canUseUnitAction(playerId, u)) { out.push(u.id); continue; }
      }
      if (!u.hasAttacked) {
        vis = vis || this.getVisibleHexes(playerId);
        if (this._hasTargetInRange(playerId, u, vis)) { out.push(u.id); continue; }
      }
      if (u.isGeneral) {
        const g = GENERALS.find(x => x.id === u.generalId);
        if (!u.hasAttacked && g && player.units.some(t => !t.isGeneral && t.q !== null && t.morale < t.maxMorale && hexDistance(u.q, u.r, t.q, t.r) <= Math.floor(g.charisma / 5))) { out.push(u.id); continue; }
        if (generalAbility(g) && !u.hasUsedAbility && !(u.abilityCooldown > 0)) { out.push(u.id); continue; }
      }
    }
    return out;
  }

  // Remaining speed only counts when it pays for at least one step (same rules as moveUnit)
  _canStepSomewhere(playerId, unit, vis) {
    const blocked = (k) => {
      const occ = this.occupantAt(k);
      return !!occ && this.canSee(playerId, occ, occ.q, occ.r, vis);
    };
    const ab = this.ability(unit);
    const transit = ab && ab.type === 'trample' ? blocked : null;
    const start = this.nodeOf(unit);
    const { dist } = rules.reachable(this.moveTable(), {
      start: { q: unit.q, r: unit.r, level: unit.level }, maxCost: unit.speedRemaining, minStep: rules.hasFullSpeed(unit), mounted: rules.isMounted(unit),
      hexAt: (k) => this.hexMap[k] || null, blocked, transit,
      segAt: (a, b, c, d) => this.segmentData[segmentEdgeKey(a, b, c, d)] || null, ...this.reachOpts(),
    });
    for (const k of dist.keys()) if (k !== start && !blocked(k)) return true;
    return false;
  }

  // Sabotage / build / vanish still possible this turn
  _canUseUnitAction(playerId, unit) {
    const ab = this.ability(unit);
    if (!ab || unit.speedRemaining < ab.cost) return false;
    if (ab.type === 'ambush') {
      if (unit.vanishedDay === this.dayNumber()) return false;
      return !this.players.some(p => p.id !== playerId && !this.areAllies(playerId, p.id) && p.units.some(e => e.q !== null && hexDistance(e.q, e.r, unit.q, unit.r) <= ab.range && this.canSee(playerId, e)));
    }
    if (ab.type !== 'sabotage' && ab.type !== 'build') return false;
    for (const [dq, dr] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) {
      const q = unit.q + dq, r = unit.r + dr, hk = hexKey(q, r);
      if (!this.hexMap[hk]) continue;
      const seg = this.segmentData[segmentEdgeKey(unit.q, unit.r, q, r)] || null;
      if (ab.type === 'sabotage') {
        const opt = rules.sabotageOption(seg, this.terrainData[hk]);
        if (opt && !(opt.target === 'hex' && this.unitMap[hk])) return true;
      } else if (rules.buildOptions(seg, this.terrainData[hk]).some(o => !(o.target === 'hex' && o.id === 'pont' && this.unitMap[hk]))) return true;
    }
    return false;
  }

  canPlayerAct(playerId) {
    return this.unitsAbleToAct(playerId).length > 0;
  }

  _hasTargetInRange(playerId, unit, vis) {
    for (const p of this.players) {
      if (p.id === playerId || p.isEliminated || this.areAllies(playerId, p.id)) continue;
      for (const t of p.units) {
        if (t.q === null) continue;
        if (this.combatKind(unit, t) && this.canSee(playerId, t, t.q, t.r, vis)) return true;
      }
    }
    return false;
  }

  endTurn() {
    return this.turns.endTurn(this);
  }

  // Pass the turn if the active player got eliminated during their own turn
  settleTurn() {
    return this.turns.settle(this);
  }

  // The general is dead or gone: the army is out, its troops lose their maximum morale (always routed) and flee
  // until another general rallies them
  _loseGeneral(player) {
    player.isEliminated = true;
    for (const u of player.units) {
      if (u.isGeneral || u.q === null) continue;
      u.morale -= u.maxMorale;
      u.isFleeing = true;
      u.stance = 'marche';
      u.march = null;
    }
    this._dropObjectives(player.id);
    this._checkVictory();
  }

  // Troops of an army whose general is gone
  isLeaderless(unit) {
    const owner = unit && this.getPlayer(unit.playerId);
    return !!owner && owner.isEliminated && !owner.units.some(u => u.isGeneral);
  }

  // Leaderless troops keep fleeing on their own, once per round
  processLeaderless() {
    const fled = [];
    for (const p of this.players) {
      if (!p.isEliminated || p.units.some(u => u.isGeneral)) continue;
      for (const u of p.units) this._initUnitSpeedForTurn(u);
      fled.push(...this._processFleeing(p.id));
    }
    return fled;
  }

  _transferUnit(unit, toPlayer) {
    const from = this.getPlayer(unit.playerId);
    if (from) from.units = from.units.filter(u => u.id !== unit.id);
    unit.playerId = toPlayer.id;
    unit.march = null;
    toPlayer.units.push(unit);
  }

  eliminatePlayer(playerId) {
    const p = this.getPlayer(playerId);
    if (!p || p.isEliminated) return false;
    p.isEliminated = true;
    this._dropObjectives(playerId);
    for (const id of Object.keys(this.pendingAttacks)) {
      const a = this.pendingAttacks[id];
      if (a.attackerPlayerId === playerId || a.targetPlayerId === playerId) delete this.pendingAttacks[id];
    }
    this._checkVictory();
    return true;
  }

  _applyPassives() {
    for (const p of this.players) {
      if (p.isEliminated) continue;
      const general = GENERALS.find(g => g.id === p.generalId);
      if (!general) continue;

      if (general.id === 'ou_ki') {
        // Enemy generals -3 in stats (handled during combat resolution via game state)
        // Piétaille passive: +1 intimid (applied on unit creation)
      }
      if (general.id === 'mou_bu') {
        // +1 power for all units of Mou Bu (handled in combat)
      }
    }
  }
}

module.exports = GameRoom;
