// Simultaneous mode: resolution of one turn of orders, tick by tick (rules: docs/mode-simultane.md).
//
// resolveTurn(room, ordersByPlayer, seed) mutates the room (positions, combats, deaths...) and returns
//   { seed, ticks, full, views: { [playerId]: { ticks } }, combats, durationMs }
// where every view is a list of ticks [{ t, events }] filtered by what that player saw at that moment
// (`full` = everything, for spectators with full vision). Tick 0 = preparation (fleeing, stances, abilities, motivation).
// Each later tick: (A) ranged fire and reaction fire, (B) simultaneous movement of one hex, (C) contacts / zone of
// control, (D) melee. All dice come from a generator seeded with `seed`: same room + orders + seed = same result.
//
// Timeline events (k = kind), per recipient:
//   move   { u, from:[q,r], to:[q,r], f }        unit seen before and after the step (own units always)
//   appear { u, unit, at:[q,r] }                  enemy entering the recipient's sight (slim unit descriptor)
//   vanish { u }                                  enemy leaving the recipient's sight
//   flee   { u, from, to } / fled { u }           routed unit running to the edge / leaving the map
//   stance { u, s }      facing { u, f }
//   ability { u, playerId, name, effects, targetPlayerId }      motivate { u, success, count, d20?, charisma? }
//   ambush { u, by, q, r, playerId, byPlayerId }  a move ran into a hidden enemy (it stops, the ambusher is revealed)
//   combat { kind: ranged|reaction|melee|charge|encounter|duel, log }   log = combat log (views.combatFor)
//   shot_lost { u, targetId }                     (owner only) the target never came within range and sight
const { hexDistance, hexKey, hexFacing, hexFacingRanged, segmentEdgeKey } = require('../HexUtils');
const rules = require('./index');
const { combatFor } = require('../views');

const { RULES } = rules;
const DIRS = rules.DIRS;
const ALL = '*';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function idNum(id) {
  const n = parseInt(String(id).replace(/^\D+/, ''), 10);
  return Number.isFinite(n) ? n : 0;
}

// Per-turn priority: a seeded shuffle of the units (same seed = same order), so that no army wins every tie
let RANK = null;
function rankOf(id) {
  return RANK && RANK.has(id) ? RANK.get(id) : idNum(id);
}

function byId(a, b) {
  return rankOf(a.u.id) - rankOf(b.u.id) || (a.u.id < b.u.id ? -1 : a.u.id > b.u.id ? 1 : 0);
}

function shuffledRanks(ids, seed) {
  const rnd = mulberry32((seed ^ 0x9E3779B9) >>> 0);
  const order = [...ids].sort((a, b) => idNum(a) - idNum(b) || (a < b ? -1 : a > b ? 1 : 0));
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return new Map(order.map((id, i) => [id, i]));
}

function alive(room, u) {
  const p = room.getPlayer(u.playerId);
  return !!p && p.units.includes(u) && u.q !== null;
}

function reactionOf(u, c) {
  const S = RULES.simultaneous;
  if (u.isGeneral) return 'counter';
  if (u.stance === 'marche' && c && c.moved > 0) return S.marchMovingReaction;
  return S.stanceReaction[u.stance] || 'rien';
}

// a can strike t from where it stands (range, heights, wall walks above the gates: GameRoom.combatKind)
function inRange(room, a, t) { return !!room.combatKind(a, t); }
function inMelee(room, a, t) { return room.combatKind(a, t) === 'melee'; }
// position of a unit as a path step: [q, r], or [q, r, 1] on the wall walk above a gate
function posOf(u) { return u.level ? [u.q, u.r, 1] : [u.q, u.r]; }

function resolveTurn(room, ordersByPlayer, seed) {
  room._rng = mulberry32(seed);
  try {
    return run(room, ordersByPlayer || {}, seed);
  } finally {
    room._rng = null;
    RANK = null;
  }
}

function run(room, ordersByPlayer, seed) {
  const S = RULES.simultaneous;
  const recipients = [...room.players.map(p => p.id), ALL];
  const views = Object.fromEntries(recipients.map(id => [id, []]));
  let tick = null;
  const newTick = (t) => { tick = { t, events: Object.fromEntries(recipients.map(id => [id, []])) }; return tick; };
  const finishTick = () => { for (const id of recipients) views[id].push({ t: tick.t, events: tick.events[id] }); };
  const send = (id, ev) => { if (ev) tick.events[id].push(ev); };

  // ---- sight: per recipient, the enemy units it currently sees (kept up to date after every sub-phase) ----
  const seen = {};
  const unitsOnBoard = () => {
    const out = [];
    for (const p of room.players) for (const u of p.units) if (u.q !== null) out.push(u);
    return out;
  };
  const computeSight = () => {
    const out = {};
    const units = unitsOnBoard();
    for (const p of room.players) {
      const vis = room.getVisibleHexes(p.id);
      out[p.id] = new Set(units.filter(u => u.playerId === p.id || room.canSee(p.id, u, u.q, u.r, vis)).map(u => u.id));
    }
    out[ALL] = new Set(units.map(u => u.id));
    return out;
  };
  const sees = (id, u) => (id === ALL || u.playerId === id || seen[id].has(u.id));
  const slim = (u) => room._slimUnit(u, room.getPlayer(u.playerId));
  // moved: Map unitId -> { u, from, to, kind }; emits move / appear / vanish and refreshes `seen`
  const refreshSight = (moved = new Map()) => {
    const next = computeSight();
    const units = unitsOnBoard();
    for (const id of recipients) {
      for (const u of units) {
        const was = id === ALL || u.playerId === id || seen[id].has(u.id);
        const now = next[id].has(u.id);
        const m = moved.get(u.id);
        if (m && was && now) send(id, { k: m.kind, u: u.id, from: m.from, to: m.to, f: u.facing });
        else if (!was && now) send(id, { k: 'appear', u: u.id, unit: slim(u), at: [u.q, u.r] });
        else if (was && !now) send(id, { k: 'vanish', u: u.id });
      }
    }
    for (const id of recipients) seen[id] = next[id];
  };
  // event visible to the recipients who see unit u (owner and spectators included)
  const sendSeen = (u, ev) => { for (const id of recipients) if (sees(id, u)) send(id, ev); };

  // ---- controls ----
  const ctl = new Map();
  for (const u of unitsOnBoard()) {
    const p = room.getPlayer(u.playerId);
    const o = (!p.isEliminated && ordersByPlayer[p.id] && ordersByPlayer[p.id][u.id]) || { type: 'hold' };
    ctl.set(u.id, {
      u, o, owner: p.id,
      budget: u.speedRemaining || 0, speed0: u.speedRemaining || 0,
      path: (o.type === 'move' || o.type === 'attack' || o.type === 'charge') && Array.isArray(o.path) ? o.path.map(st => st.slice()) : [],
      target: (o.type === 'attack' || o.type === 'charge') ? o.targetId : null,
      lastSeen: null,
      ranged: o.type === 'attack' && (u.range || 1) > 1,
      reactor: false,
      moved: 0, done: false, struck: false, fired: false, chargeUsed: false,
      inRange: new Set(), reactQueue: [],
    });
  }
  RANK = shuffledRanks([...ctl.keys()], seed);
  const ctls = () => [...ctl.values()].filter(c => alive(room, c.u)).sort(byId);
  function applyStance(u, s) {
    u.stance = s;
    room._record('stance', { u: u.id, s });
    sendSeen(u, { k: 'stance', u: u.id, s });
  }
  const pathTrail = new Map(); // replay: unitId -> visited hexes since the last flush
  const flushTrails = () => {
    for (const [id, trail] of pathTrail) if (trail.length > 1) room._record('move', { u: id, path: trail });
    pathTrail.clear();
  };

  seen[ALL] = new Set();
  Object.assign(seen, computeSight());
  room._record('resolution', { seed });

  // ---------------- tick 0: preparation ----------------
  newTick(0);
  {
    const before = new Map(unitsOnBoard().filter(u => u.isFleeing).map(u => [u.id, { u, q: u.q, r: u.r }]));
    const fled = [];
    for (const p of room.players) if (!p.isEliminated) fled.push(...room._processFleeing(p.id));
    fled.push(...room.processLeaderless());
    for (const f of fled) {
      const b = before.get(f.unitId);
      if (b) sendSeen(b.u, { k: 'fled', u: f.unitId });
    }
    const moved = new Map();
    for (const [id, b] of before) {
      if (!alive(room, b.u)) { for (const r of recipients) seen[r].delete(id); continue; }
      if (b.u.q !== b.q || b.u.r !== b.r) moved.set(id, { u: b.u, from: [b.q, b.r], to: [b.u.q, b.u.r], kind: 'flee' });
    }
    if (moved.size) refreshSight(moved);

    for (const c of ctls()) {
      const { u, o } = c;
      if (u.isFleeing) { c.done = true; continue; }
      if (o.stance && !u.isGeneral && o.stance !== u.stance && c.budget > 0) {
        c.budget = Math.max(0, rules.snap(c.budget - S.stanceCost));
        // posture on a waypoint: paid now, taken after the stanceAt-th step (or at the end of the turn if stopped before)
        if (o.stanceAt) c.pendingStance = o.stance;
        else applyStance(u, o.stance);
      }
      // stance changes along the route: paid now, each taken after its step (or at the end of the turn if stopped before)
      const steps = !u.isGeneral && o.stanceSteps && o.path ? o.stanceSteps.filter(s => s.at <= o.path.length) : [];
      if (steps.length && c.budget > 0) {
        c.budget = Math.max(0, rules.snap(c.budget - steps.length * S.stanceCost));
        c.pendingSteps = steps.map(s => ({ ...s }));
      }
      if (o.facing != null) c.budget = Math.max(0, rules.snap(c.budget - S.facingCost));
      if (o.unitAbility && !u.isGeneral) {
        const ua = o.unitAbility;
        u.speedRemaining = c.budget;
        const res = ua.kind === 'vanish' ? room.vanish(c.owner, u.id)
          : ua.kind === 'sabotage' ? room.sabotage(c.owner, u.id, ua.q, ua.r)
            : room.build(c.owner, u.id, ua.q, ua.r, ua.build);
        if (res.ok) {
          c.budget = u.speedRemaining;
          if (ua.kind !== 'vanish') {
            // the others learn what changed, never the hex the unit stands on
            const ev = { k: 'map_edit', kind: res.kind, target: res.target, q: res.q, r: res.r, from: res.from, to: res.to };
            for (const id of recipients) send(id, id === c.owner || id === ALL ? { ...ev, q1: res.q1, r1: res.r1, u: u.id } : ev);
          } else {
            for (const id of recipients) if (id === c.owner || id === ALL) send(id, { k: 'vanish', u: u.id });
          }
        } else if (recipients.includes(c.owner)) send(c.owner, { k: 'ability_failed', u: u.id, reason: res.error });
      }
      if (o.ability && u.isGeneral) {
        const res = room.useGeneralAbility(c.owner, null, o.ability.targetId || null);
        if (res.ok) {
          const ev = { k: 'ability', playerId: c.owner, name: res.combatLog.abilityUsed, effects: res.combatLog.effects, targetPlayerId: res.combatLog.targetPlayerId || null };
          for (const id of recipients) send(id, sees(id, u) ? { ...ev, u: u.id } : ev);
        }
      }
      if (o.type === 'motivate' && u.isGeneral) {
        const res = room.motivateUnit(c.owner, u.id);
        if (res.ok) {
          for (const id of recipients) {
            if (id === c.owner || id === ALL) send(id, { k: 'motivate', u: u.id, success: res.success, count: res.count, rallied: res.rallied, d20: res.d20, charisma: res.charisma, moralGain: res.moralGain });
            else if (sees(id, u)) send(id, { k: 'motivate', u: u.id, success: res.success, count: res.count, rallied: res.rallied });
          }
        }
        c.done = true;
      }
      if (o.type === 'hold') c.done = true;
    }
    // shooters in the reaction stance (after this turn's stance changes) holding their ground; they do not fire
    // at enemies already in range at the start
    for (const c of ctls()) {
      c.reactor = (c.u.range || 1) > 1 && !c.u.isGeneral && !c.u.isFleeing && c.o.type === 'hold' && c.u.stance === S.reactionFireStance;
      if (c.reactor) c.inRange = enemiesInRange(c);
    }
  }
  finishTick();

  function enemiesInRange(c) {
    const out = new Set();
    for (const p of room.players) {
      if (room.areAllies(p.id, c.owner)) continue;
      for (const e of p.units) {
        if (e.q === null) continue;
        if (seen[c.owner].has(e.id) && inRange(room, c.u, e)) out.add(e.id);
      }
    }
    return out;
  }

  const ended = () => room.phase !== 'battle';

  // ---- combat helpers ----
  function chargeExtra(c, target) {
    const u = c.u;
    if (c.chargeUsed || c.moved < S.charge.minHexes) return null;
    if (!(c.o.type === 'charge' || u.stance === 'charge')) return null;
    c.chargeUsed = true;
    if (target.typeId === S.antiCharge.lancierTypeId) return { attack: -S.antiCharge.attackMalus, power: 0, charge: 'stopped' };
    if (!target.isGeneral && target.stance === 'defense_combat') return { attack: 0, power: 0, charge: 'cancelled' };
    return { attack: S.charge.attack, power: S.charge.power, charge: 'bonus' };
  }

  function emitCombat(kind, attacker, target, log, aOwner, tOwner, seeBefore, extra) {
    for (const id of recipients) {
      let out;
      if (id === ALL) out = log;
      else out = combatFor(log, { attackerPlayerId: aOwner, targetPlayerId: tOwner, viewerId: id, seeAttacker: seeBefore[id].a, seeTarget: seeBefore[id].t });
      if (out) send(id, { k: 'combat', kind, charge: extra && extra.charge ? extra.charge : undefined, log: out });
    }
  }

  function witnesses(attacker, target) {
    const w = {};
    for (const id of recipients) w[id] = { a: sees(id, attacker), t: sees(id, target) };
    return w;
  }

  // Compute every strike of a phase from the state at the start of the phase, then apply them in order:
  // a unit destroyed (or routed) earlier in the phase no longer strikes and can no longer be struck.
  function resolveStrikes(strikes) {
    const snap = new Map();
    const frozen = (u) => { if (!snap.has(u.id)) snap.set(u.id, { ...u }); return snap.get(u.id); };
    for (const s of strikes) { frozen(s.a); frozen(s.t); }
    const planned = strikes.map(s => {
      if (s.duel) return s;
      const isCac = s.trample || inMelee(room, s.a, s.t) || s.kind === 'encounter';
      const wanted = s.trample ? 'rien' : s.kind === 'encounter' ? 'counter' : reactionOf(s.t, ctl.get(s.t.id));
      const choice = room.effectiveDefense(s.a, s.t, isCac, wanted);
      const kind = isCac && (s.kind === 'ranged' || s.kind === 'reaction') ? 'melee' : s.kind;
      return { ...s, kind, isCac, choice, result: room._resolveCombat(frozen(s.a), frozen(s.t), isCac, choice, s.extra) };
    });
    let n = 0;
    for (const s of planned) {
      if (ended()) break;
      const { a, t } = s;
      if (!alive(room, a) || !alive(room, t) || a.isFleeing) continue;
      const aP = room.getPlayer(a.playerId), tP = room.getPlayer(t.playerId);
      const w = witnesses(a, t);
      a.hasAttacked = true;
      room._reveal(a);
      let log;
      if (s.duel) {
        log = room._resolveDuel(a, t, aP, tP).combatLog;
      } else {
        a.facing = s.isCac ? hexFacing(a.q, a.r, t.q, t.r) : hexFacingRanged(a.q, a.r, t.q, t.r);
        if (s.isCac && (s.choice === 'counter' || s.choice === 'absorb')) {
          t.facing = hexFacing(t.q, t.r, a.q, a.r);
          room._reveal(t);
        }
        log = room._applyCombat(a, t, s.isCac, s.choice, s.result, aP, tP);
        if (s.extra && s.extra.charge) log.charge = s.extra.charge;
        if (s.trample) log.trample = true;
      }
      n++;
      emitCombat(s.duel ? 'duel' : s.kind, a, t, log, aP.id, tP.id, w, s.extra);
      for (const id of recipients) {
        if (log.targetKilled) seen[id].delete(t.id);
        if (log.attackerKilled) seen[id].delete(a.id);
      }
      if (s.c) s.c.struck = true;
      if (s.c2) s.c2.struck = true;
    }
    return n;
  }

  // ---- movement helpers ----
  function blockedFor(c) {
    const own = c.owner;
    return (k) => {
      const occ = room.occupantAt(k);
      return !!occ && occ !== c.u && (occ.playerId === own || seen[own].has(occ.id));
    };
  }

  // Melee approach: first step of the cheapest path to a hex adjacent to the target (or as close as possible)
  function approachStep(c, tq, tr) {
    const u = c.u;
    const { dist, prev } = rules.reachable(room.moveTable(), {
      start: { q: u.q, r: u.r, level: u.level }, maxCost: c.budget, minStep: c.moved === 0 && c.budget === c.speed0, mounted: rules.isMounted(u),
      hexAt: (k) => room.hexMap[k] || null, blocked: blockedFor(c),
      segAt: (a, b, cc, d) => room.segmentData[segmentEdgeKey(a, b, cc, d)] || null, ...room.reachOpts(),
    });
    const startKey = room.nodeOf(u);
    const d0 = hexDistance(u.q, u.r, tq, tr);
    let best = null;
    for (const [k, cost] of dist) {
      if (k === startKey) continue;
      const [q, r] = rules.stepOf(k);
      const d = hexDistance(q, r, tq, tr);
      if (d === 0 || d >= d0) continue;
      const better = !best || d < best.d || (d === best.d && (cost < best.cost || (cost === best.cost && k < best.k)));
      if (better) best = { k, d, cost };
    }
    if (!best) return null;
    const path = rules.pathFromPrev(prev, startKey, best.k);
    return path && path.length ? path[0] : null;
  }

  function targetUnit(c) {
    const t = c.target ? room.findUnit(c.target) : null;
    if (!t || !alive(room, t)) return null;
    // a target rallied into this side (or an ally's) during the turn is no longer an enemy
    if (t.playerId === c.u.playerId || room.areAllies(c.u.playerId, t.playerId)) return null;
    return t;
  }

  function wantedStep(c) {
    const u = c.u;
    if (c.done || u.isFleeing) return null;
    if (c.ranged) {
      // walks its approach path until the target is in range and in sight, then stops to shoot
      if (c.fired || !c.path.length) return null;
      const t = targetUnit(c);
      if (!t) { c.done = true; return null; }
      if (seen[c.owner].has(t.id) && inRange(room, u, t)) return null;
      return c.path[0];
    }
    if (c.o.type === 'move') return c.path.length ? c.path[0] : null;
    if (c.o.type === 'attack' || c.o.type === 'charge') {
      const t = targetUnit(c);
      if (!t) { c.done = true; return null; }
      if (seen[c.owner].has(t.id)) { c.lastSeen = [t.q, t.r]; if (inMelee(room, u, t)) return null; }
      else if (c.lastSeen && hexDistance(u.q, u.r, c.lastSeen[0], c.lastSeen[1]) <= 1) return null;
      // route chosen by the player: followed first (contact with the target stops it), then the unit closes in
      if (c.path.length) return c.path[0];
      if (!c.lastSeen) return null;
      return approachStep(c, c.lastSeen[0], c.lastSeen[1]);
    }
    return null;
  }

  // enemies in melee contact with node pos ([q, r] or [q, r, 1]): ground neighbours, or a direct access to a wall walk
  function adjacentEnemies(c, pos) {
    const out = [];
    const k = rules.stepKey(pos);
    const near = pos[2] ? [] : DIRS.map(([dq, dr]) => hexKey(pos[0] + dq, pos[1] + dr));
    const links = room.gates && room.gates.links[k];
    if (links) near.push(...links);
    for (const nk of near) {
      const occ = room.occupantAt(nk);
      if (occ && !room.areAllies(occ.playerId, c.owner) && alive(room, occ)) out.push(occ);
    }
    return out;
  }

  // ---------------- ticks ----------------
  let combats = 0;
  for (let t = 1; t <= S.maxTicks && !ended(); t++) {
    newTick(t);
    let activity = false;

    // (A) ranged fire, then reaction fire, on the positions at the start of the tick
    const shots = [];
    for (const c of ctls()) {
      if (c.fired || c.u.isFleeing) continue;
      if (c.ranged) {
        const tgt = targetUnit(c);
        if (!tgt) continue;
        if (seen[c.owner].has(tgt.id) && inRange(room, c.u, tgt)) {
          shots.push({ a: c.u, t: tgt, c, kind: 'ranged' });
          c.fired = true;
        }
      } else if (c.reactor && c.reactQueue.length) {
        const cands = c.reactQueue.map(id => room.findUnit(id)).filter(e => e && alive(room, e) && seen[c.owner].has(e.id) && inRange(room, c.u, e));
        c.reactQueue = [];
        if (!cands.length) continue;
        cands.sort((x, y) => hexDistance(c.u.q, c.u.r, x.q, x.r) - hexDistance(c.u.q, c.u.r, y.q, y.r) || rankOf(x.id) - rankOf(y.id));
        shots.push({ a: c.u, t: cands[0], c, kind: 'reaction' });
        c.fired = true;
      }
    }
    if (shots.length) {
      const n = resolveStrikes(shots);
      combats += n;
      activity = activity || n > 0;
      refreshSight();
      if (ended()) { finishTick(); break; }
    }

    // (B) simultaneous movement: one hex per tick, fixpoint over contests / swaps / occupied hexes
    const props = new Map(); // unitId -> { c, from, to, key, cost, ok }
    for (const c of ctls()) {
      const step = wantedStep(c);
      if (!step) continue;
      const cost = room.stepCostNodes(c.u, room.nodeOf(c.u), rules.stepKey(step));
      const minStep = c.moved === 0 && c.budget > 0 && c.budget === c.speed0; // nothing spent yet: one step is always allowed
      if (!isFinite(cost) || (cost > c.budget + 1e-9 && !minStep)) {
        // a melee attacker whose route no longer fits drops it and closes in directly on the next tick
        if (!c.ranged && c.target && c.path.length && c.path[0] === step) { c.path = []; continue; }
        c.done = true; if (c.o.type === 'move') c.path = []; continue;
      }
      props.set(c.u.id, { c, from: posOf(c.u), to: step, key: rules.stepKey(step), cost, ok: true });
    }
    const encounters = [];
    const bumps = [];
    const ambushes = [];
    const engaged = new Set();
    const addEncounter = (x, y) => {
      if (engaged.has(x.c.u.id) || engaged.has(y.c.u.id)) return;
      engaged.add(x.c.u.id); engaged.add(y.c.u.id);
      encounters.push([x.c, y.c]);
    };
    for (let changed = true; changed;) {
      changed = false;
      const live = [...props.values()].filter(p => p.ok).sort((a, b) => byId(a.c, b.c));
      // contests for the same hex
      const byHex = new Map();
      for (const p of live) { if (!byHex.has(p.key)) byHex.set(p.key, []); byHex.get(p.key).push(p); }
      for (const group of byHex.values()) {
        if (group.length < 2) continue;
        const owners = new Set(group.map(p => p.c.owner));
        if (owners.size === 1 || group.every(p => room.areAllies(p.c.owner, group[0].c.owner))) {
          group.sort((a, b) => b.c.speed0 - a.c.speed0 || byId(a.c, b.c));
          for (const p of group.slice(1)) { p.ok = false; changed = true; }
        } else {
          for (const p of group) { p.ok = false; changed = true; }
          for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
            if (!room.areAllies(group[i].c.owner, group[j].c.owner)) addEncounter(group[i], group[j]);
          }
        }
      }
      if (changed) continue;
      // swaps
      const at = new Map(live.map(p => [rules.stepKey(p.from), p]));
      for (const p of live) {
        const other = at.get(p.key);
        if (!other || other === p || !other.ok) continue;
        if (other.key === rules.stepKey(p.from) && !room.areAllies(other.c.owner, p.c.owner)) {
          p.ok = false; other.ok = false; changed = true;
          addEncounter(p, other);
        }
      }
      if (changed) continue;
      // hex occupied by a unit that stays
      for (const p of live) {
        const occ = room.occupantAt(p.key);
        if (!occ || occ === p.c.u) continue;
        const leaving = props.get(occ.id);
        if (leaving && leaving.ok) continue;
        p.ok = false; changed = true;
        if (room.areAllies(occ.playerId, p.c.owner)) continue; // waits behind an ally
        if (!seen[p.c.owner].has(occ.id)) ambushes.push({ c: p.c, by: occ });
        else if (!engaged.has(p.c.u.id)) bumps.push({ c: p.c, t: occ });
      }
    }
    const moves = [...props.values()].filter(p => p.ok);
    for (const p of moves) room._vacate(p.c.u);
    const moved = new Map();
    for (const p of moves) {
      const { c } = p;
      const u = c.u;
      room._setPos(u, p.to[0], p.to[1], p.to[2] ? 1 : 0);
      if (p.from[0] !== u.q || p.from[1] !== u.r) u.facing = hexFacing(p.from[0], p.from[1], u.q, u.r);
      u.hasMoved = true;
      c.budget = Math.max(0, rules.snap(c.budget - p.cost));
      c.moved++;
      if (c.path.length) c.path.shift();
      room._occupy(u);
      if (c.pendingStance && c.moved >= c.o.stanceAt && !u.isFleeing) { applyStance(u, c.pendingStance); c.pendingStance = null; }
      while (c.pendingSteps && c.pendingSteps.length && c.moved >= c.pendingSteps[0].at && !u.isFleeing) applyStance(u, c.pendingSteps.shift().stance);
      moved.set(u.id, { u, from: p.from, to: posOf(u), kind: 'move' });
      if (!pathTrail.has(u.id)) pathTrail.set(u.id, [p.from]);
      pathTrail.get(u.id).push(posOf(u));
    }
    const ambush = (c, by) => {
      // the ambushed unit loses the rest of its speed and its orders: no strike or shot this turn
      c.done = true; c.path = []; c.budget = 0; c.target = null;
      room._reveal(by);
      c.u.facing = hexFacing(c.u.q, c.u.r, by.q, by.r);
      const ev = { k: 'ambush', u: c.u.id, by: by.id, q: by.q, r: by.r, playerId: c.owner, byPlayerId: by.playerId };
      for (const id of recipients) if (id === ALL || id === c.owner || id === by.playerId) send(id, ev);
    };
    for (const a of ambushes) ambush(a.c, a.by);
    const prevSeen = { ...seen };
    if (moves.length || ambushes.length) refreshSight(moved);
    activity = activity || moves.length > 0;

    // (C) contacts: arriving next to an enemy stops the unit (zone of control); melee attackers re-target it.
    // Discovering an enemy hidden in cover this way is an ambush: the unit loses the rest of its movement.
    for (const p of moves) {
      const { c } = p;
      const u = c.u;
      const before = new Set(adjacentEnemies(c, p.from).map(e => e.id));
      const fresh = adjacentEnemies(c, posOf(u)).filter(e => !before.has(e.id) && seen[c.owner].has(e.id));
      if (!fresh.length) continue;
      const hidden = fresh.find(e => !prevSeen[c.owner].has(e.id) && room._inCover(e.q, e.r));
      if (hidden) { ambush(c, hidden); continue; }
      if (c.o.type === 'move') {
        c.done = true;
        continue;
      }
      const tgt = targetUnit(c);
      if (tgt && inMelee(room, u, tgt)) continue;
      fresh.sort((x, y) => rankOf(x.id) - rankOf(y.id));
      c.target = fresh[0].id;
      c.lastSeen = [fresh[0].q, fresh[0].r];
    }
    for (const c of ctls()) {
      if (!c.reactor || c.fired) continue;
      const now = enemiesInRange(c);
      for (const id of now) if (!c.inRange.has(id)) c.reactQueue.push(id);
      c.inRange = now;
    }

    // (D) melee: encounters, bumps into a unit that stayed, attack / charge orders in contact
    const strikes = [];
    const striking = new Set();
    for (const [x, y] of encounters) {
      if (x.u.isFleeing || y.u.isFleeing) continue;
      let a = x, d = y;
      const xc = x.o.type === 'charge' || x.u.stance === 'charge', yc = y.o.type === 'charge' || y.u.stance === 'charge';
      if (yc && !xc) { a = y; d = x; } else if (xc === yc && room._random() < 0.5) { a = y; d = x; }
      a.done = true; d.done = true;
      striking.add(a.u.id); striking.add(d.u.id);
      if (a.u.isGeneral && d.u.isGeneral) strikes.push({ a: a.u, t: d.u, c: a, c2: d, kind: 'encounter', duel: true });
      else strikes.push({ a: a.u, t: d.u, c: a, c2: d, kind: 'encounter', extra: chargeExtra(a, d.u) });
    }
    for (const { c, t: occ } of bumps) {
      if (striking.has(c.u.id) || c.struck || c.u.isFleeing || c.ranged) continue;
      c.done = true;
      striking.add(c.u.id);
      if (c.u.isGeneral && occ.isGeneral) strikes.push({ a: c.u, t: occ, c, kind: 'melee', duel: true });
      else { const extra = chargeExtra(c, occ); strikes.push({ a: c.u, t: occ, c, kind: extra && extra.charge === 'bonus' ? 'charge' : 'melee', extra }); }
    }
    const pending = [];
    for (const c of ctls()) {
      if (c.struck || c.ranged || striking.has(c.u.id) || c.u.isFleeing) continue;
      if (c.o.type !== 'attack' && c.o.type !== 'charge') continue;
      const tgt = targetUnit(c);
      if (!tgt || !inMelee(room, c.u, tgt) || !seen[c.owner].has(tgt.id)) continue;
      pending.push({ c, tgt });
    }
    for (const { c, tgt } of pending) {
      if (striking.has(c.u.id)) continue;
      const back = ctl.get(tgt.id);
      const mutual = back && !striking.has(tgt.id) && !back.struck && (back.o.type === 'attack' || back.o.type === 'charge') && back.target === c.u.id && pending.some(p => p.c === back);
      c.done = true;
      striking.add(c.u.id);
      if (mutual) {
        back.done = true;
        striking.add(tgt.id);
        const charges = (x) => x.o.type === 'charge' || x.u.stance === 'charge';
        const [x, y] = charges(back) && !charges(c) ? [back, c] : [c, back];
        if (x.u.isGeneral && y.u.isGeneral) strikes.push({ a: x.u, t: y.u, c: x, c2: y, kind: 'encounter', duel: true });
        else strikes.push({ a: x.u, t: y.u, c: x, c2: y, kind: 'encounter', extra: chargeExtra(x, y.u) });
        continue;
      }
      if (c.u.isGeneral && tgt.isGeneral) { strikes.push({ a: c.u, t: tgt, c, kind: 'melee', duel: true }); continue; }
      const extra = chargeExtra(c, tgt);
      strikes.push({ a: c.u, t: tgt, c, kind: extra && extra.charge === 'bonus' ? 'charge' : 'melee', extra });
    }
    if (strikes.length) {
      flushTrails();
      const n = resolveStrikes(strikes);
      combats += n;
      activity = activity || n > 0;
      refreshSight();
    }
    for (const c of ctl.values()) if (c.u.isFleeing) c.done = true;
    finishTick();
    if (!activity) break;
  }
  flushTrails();

  // ---------------- end of the turn ----------------
  newTick(-1);
  if (!ended()) {
    for (const c of ctls()) {
      if (c.ranged && !c.fired && !c.u.isFleeing) {
        for (const id of [c.owner, ALL]) send(id, { k: 'shot_lost', u: c.u.id, targetId: c.target });
      }
      if (c.pendingStance && !c.u.isFleeing) { applyStance(c.u, c.pendingStance); c.pendingStance = null; }
      if (c.pendingSteps && c.pendingSteps.length && !c.u.isFleeing) { applyStance(c.u, c.pendingSteps[c.pendingSteps.length - 1].stance); c.pendingSteps = null; }
      // a march that goes on keeps its facing for the end of the route
      if (c.o.facing != null && !c.u.isFleeing && !c.struck && !(c.o.marchRest && c.o.marchRest.length)) {
        c.u.facing = c.o.facing;
        room._record('facing', { u: c.u.id, f: c.o.facing });
        sendSeen(c.u, { k: 'facing', u: c.u.id, f: c.o.facing });
      }
    }
  }
  finishTick();

  // number the ticks, drop empty trailing ticks per recipient (keep tick 0)
  const out = {};
  for (const id of recipients) {
    const list = views[id];
    const last = list[list.length - 1];
    if (last && last.t === -1) last.t = list.length > 1 ? list[list.length - 2].t + 1 : 1;
    while (list.length > 1 && !list[list.length - 1].events.length) list.pop();
    out[id] = { ticks: list };
  }
  const full = out[ALL];
  delete out[ALL];
  const P = S.playback;
  const dur = (ticks) => Math.max(P.minMs, ticks.reduce((s, tk) => s + P.tickMs + (tk.events.some(e => e.k === 'combat') ? P.combatMs : 0), 0));
  const durationMs = dur(full.ticks);
  // each player's playback lasts as long as what it sees (hidden combats or marches must not lengthen it)
  const viewDurationMs = Object.fromEntries(Object.entries(out).map(([id, v]) => [id, dur(v.ticks)]));
  return { seed, full, views: out, combats, durationMs, viewDurationMs };
}

module.exports = { resolveTurn, mulberry32 };
