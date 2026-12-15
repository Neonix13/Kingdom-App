// Simultaneous mode: every player plans secret orders at the same time, then all orders resolve together, tick by tick
// (game/rules/resolve.js). Rules: docs/mode-simultane.md. State lives in room.sim (plain JSON, serialized as-is).
//
// ---- Protocol (game/protocol.js) ----
// Room settings (lobby, host only): mode 'simultaneous' (set_mode), settings.planningTimer (s, 0 = none, else 15-600,
// default 90), settings.commandPoints (0 = 2 + ceil(Strategy / 3), else a fixed number of orders per turn).
//
// Actions (battle phase, players only):
//   set_orders     { orders: { [unitId]: order | null }, replace?: bool, turn? }   replace = the whole set (default: merge, null clears)
//                  order = { type: 'move', path: [[q, r], ...] (first step to destination, origin excluded) }
//                  attack / charge orders may carry the same kind of path (route followed before engaging)
//                        | { type: 'attack' | 'charge', targetId }     (target visible when ordered; shooters fire, melee units close in)
//                        | { type: 'hold' } | { type: 'motivate' }     (motivate: generals)
//                        + optional stance: stanceId (-2 speed), facing: 0-5 (-1 speed, applied at the end), ability: { targetId? } (generals)
//                        + optional stanceAt: n (with stance and a path: the stance changes after the n-th step instead of at tick 0)
//                        + optional stanceSteps: [{ at: n, stance }] (with a path: several changes, each after its step, -2 speed each)
//                        + optional unitAbility: { kind: 'sabotage'|'build'|'vanish', q?, r?, build? } (espion, bâtisseurs, assassin;
//                          ability cost in speed, applied at the start of the resolution)
//                  -> orders_update { turn, orders, commandPoints: { max, used }, committed }   (to the sender only)
//   commit_orders  {}  -> commit_status to everyone; when every living player has committed (or is absent for
//                         absentTurnMs), or when the planning timer expires, the turn resolves.
//   cancel_commit  {}  -> commit_status
//
// Events:
//   planning_start { turn, endsAt|null, startsAt (after the playback), commandPoints: { max } (players) }
//   commit_status  { turn, committed: [playerId], waiting: [playerId] }            (booleans only, never orders)
//   resolution     { turn, seed, durationMs, startedAt, elapsedMs, start: { units }, ticks: [{ t, events }] }
//                  per recipient: events filtered by what it saw at each tick (resolve.js); spectators get the full
//                  timeline when spectatorVision is 'full' (nothing otherwise). Sent again on reconnection while the
//                  playback is running (elapsedMs > 0). Followed by game_state (new turn) and the usual
//                  objective_captured / time_change / game_over events.
//   game_state.planning = { turn, endsAt, startsAt, committed: [playerId], commandPoints: { max, used },
//                           myOrders, myCommitted, playbackEndsAt }   (myOrders / commandPoints: players only)
const resolveRules = require('../rules/resolve');
const rules = require('../rules');
const { hexDistance, hexKey, segmentEdgeKey } = require('../HexUtils');

const { RULES } = rules;
const ORDER_TYPES = ['move', 'attack', 'charge', 'hold', 'motivate'];
const MARCH_MAX_STEPS = 200;

function alivePlayers(room) {
  return room.players.filter(p => !p.isEliminated);
}

function ensureSim(room) {
  if (!room.sim) room.sim = { orders: {}, committed: {}, planningEndsAt: null, planningStartsAt: null, playback: null };
  return room.sim;
}

function beginRound(room, first) {
  const sim = ensureSim(room);
  sim.orders = {};
  sim.committed = {};
  sim.marchPaused = {};
  for (const p of alivePlayers(room)) {
    for (const u of p.units) {
      if (!first) room._applyTurnRegen(u);
      room._initUnitSpeedForTurn(u);
    }
  }
  if (!first) prefillMarches(room);
}

// Standing marches become this turn's move orders (they use command points; when none is left the march waits).
// The player can edit or remove them: a march whose order is gone or replaced ends after the resolution.
function prefillMarches(room) {
  const sim = ensureSim(room);
  for (const p of alivePlayers(room)) {
    const max = commandPoints(room, p.id);
    for (const u of p.units) {
      if (!u.march || u.q === null) continue;
      if (u.isFleeing || room.marchContact(p.id, u)) { u.march = null; continue; }
      const res = validateOrder(room, p.id, u, { type: 'move', path: u.march.route, march: true, stanceSteps: u.march.stances || undefined });
      if (res.error || !res.order) { if (!(u.speedRemaining > 0)) sim.marchPaused[u.id] = true; else u.march = null; continue; }
      const mine = sim.orders[p.id] || (sim.orders[p.id] = {});
      if (Object.keys(mine).length >= max) { sim.marchPaused[u.id] = true; continue; }
      mine[u.id] = res.order;
    }
  }
}

// After the resolution: a march goes on when its unit walked this turn's part of it and is not in contact
function updateMarches(room, orders) {
  const sim = ensureSim(room);
  for (const p of room.players) {
    const mine = (orders && orders[p.id]) || {};
    for (const u of p.units) {
      const o = mine[u.id];
      if (!o) { if (u.march && !(sim.marchPaused && sim.marchPaused[u.id])) u.march = null; continue; }
      if (!o.marchRest || u.q === null || u.isFleeing || o.type !== 'move') { u.march = null; continue; }
      const end = o.path[o.path.length - 1];
      if (u.q !== end[0] || u.r !== end[1] || room.marchContact(p.id, u)) { u.march = null; continue; }
      u.march = { route: o.marchRest.map(s => s.slice()), dest: o.marchRest[o.marchRest.length - 1].slice() };
      const later = (o.stanceSteps || []).filter(s => s.at > o.path.length).map(s => ({ at: s.at - o.path.length, stance: s.stance }));
      if (later.length) u.march.stances = later;
    }
  }
}

function commandPoints(room, playerId) {
  const fixed = room.settings.commandPoints;
  if (fixed > 0) return fixed;
  const p = room.getPlayer(playerId);
  const g = p && p.units.find(u => u.isGeneral);
  const C = RULES.simultaneous.commandPoints;
  return C.base + Math.ceil(((g && g.strategy) || 10) / C.strategyDivisor);
}

function hasStance(room, id) {
  return typeof id === 'string' && (room.balance ? Object.prototype.hasOwnProperty.call(room.balance.stances, id) : rules.hasStance(id));
}

const isInt = (v) => Number.isInteger(v);

// Normalized order or { error }. Paths are checked by step cost only: units on the way are a matter for the resolution.
function validateOrder(room, playerId, unit, raw) {
  const S = RULES.simultaneous;
  if (!raw || typeof raw !== 'object' || !ORDER_TYPES.includes(raw.type)) return { error: 'Ordre invalide.' };
  if (unit.isFleeing) return { error: `${unit.name} est en fuite.` };
  // a stance on a step of a march (stanceAt): one of the route's stance changes, taken and paid in the turn the walk
  // reaches its step (not squeezed into this turn's part when the step lies beyond it)
  if (raw.march === true && raw.type === 'move' && raw.stance != null && raw.stance !== unit.stance && !unit.isGeneral
      && isInt(raw.stanceAt) && raw.stanceAt >= 1 && Array.isArray(raw.path) && raw.stanceAt <= raw.path.length) {
    const steps = Array.isArray(raw.stanceSteps) ? raw.stanceSteps.slice() : [];
    if (!steps.some(s => s && s.at === raw.stanceAt)) steps.push({ at: raw.stanceAt, stance: raw.stance });
    steps.sort((a, b) => ((a && a.at) || 0) - ((b && b.at) || 0));
    raw = { ...raw, stance: undefined, stanceAt: undefined, stanceSteps: steps };
  }
  const order = { type: raw.type };
  let budget = unit.speedRemaining || 0;
  if (raw.stance != null && raw.stance !== unit.stance) {
    if (unit.isGeneral) return { error: 'Les généraux n\'ont pas de posture.' };
    if (!hasStance(room, raw.stance)) return { error: 'Posture invalide.' };
    if (budget <= 0) return { error: 'Plus de vitesse disponible pour changer de posture.' };
    order.stance = raw.stance;
    budget = Math.max(0, rules.snap(budget - S.stanceCost));
  }
  if (raw.facing != null) {
    if (!isInt(raw.facing) || raw.facing < 0 || raw.facing > 5) return { error: 'Orientation invalide.' };
    order.facing = raw.facing;
    budget = Math.max(0, rules.snap(budget - S.facingCost));
  }
  if (raw.ability) {
    if (!unit.isGeneral || !unit.activeAbility) return { error: 'Pas de capacité active.' };
    if (unit.abilityCooldown > 0) return { error: `Capacité en recharge (${unit.abilityCooldown} tours restants).` };
    const targetId = raw.ability && typeof raw.ability === 'object' ? raw.ability.targetId : null;
    if (unit.activeAbility.target === 'enemy_army') {
      const tp = typeof targetId === 'string' ? room.getPlayer(targetId) : null;
      if (!tp || tp.id === playerId || tp.isEliminated || room.areAllies(playerId, tp.id)) return { error: 'Choisissez une armée ennemie cible.' };
      order.ability = { targetId };
    } else order.ability = {};
  }
  if (raw.unitAbility) {
    const ua = raw.unitAbility;
    const want = { sabotage: 'sabotage', build: 'build', vanish: 'ambush' }[ua && ua.kind];
    const ab = room.ability(unit);
    if (!want || !ab || ab.type !== want) return { error: 'Cette unité n\'a pas cette capacité.' };
    if (budget < ab.cost) return { error: `Il faut ${ab.cost} de vitesse pour la capacité.` };
    const out = { kind: ua.kind };
    if (ua.kind !== 'vanish') {
      if (!isInt(ua.q) || !isInt(ua.r) || hexDistance(unit.q, unit.r, ua.q, ua.r) !== 1 || !room.hexMap[hexKey(ua.q, ua.r)]) return { error: 'Choisissez une case voisine.' };
      out.q = ua.q; out.r = ua.r;
    }
    if (ua.kind === 'build') {
      if (!Object.prototype.hasOwnProperty.call(RULES.abilities.build_kinds, ua.build)) return { error: 'Construction inconnue.' };
      const opts = rules.buildOptions(room.segmentData[segmentEdgeKey(unit.q, unit.r, ua.q, ua.r)] || null, room.terrainData[hexKey(ua.q, ua.r)]);
      if (!opts.some(o => o.id === ua.build)) return { error: 'Construction impossible ici.' };
      out.build = ua.build;
    }
    if (ua.kind === 'sabotage' && !rules.sabotageOption(room.segmentData[segmentEdgeKey(unit.q, unit.r, ua.q, ua.r)] || null, room.terrainData[hexKey(ua.q, ua.r)])) return { error: 'Rien à saboter ici.' };
    order.unitAbility = out;
    budget = Math.max(0, rules.snap(budget - ab.cost));
  }
  // an attack / charge order may carry a route: a shooter walks it to its firing position (it fires as soon as the
  // target is in range); a melee unit follows it first, then closes in on its target
  const routed = (order.type === 'attack' || order.type === 'charge') && Array.isArray(raw.path) && raw.path.length > 0;
  // march: a move whose route goes beyond this turn's budget — this turn walks the part the budget pays for,
  // the rest (order.marchRest) carries over to the next plannings (prefilled, see beginRound)
  const march = order.type === 'move' && raw.march === true;
  // stance changes along the route: [{ at: n, stance }] (after the n-th step of the whole route; each one costs
  // stanceCost, paid in the turn it happens)
  let steps = null;
  if (raw.stanceSteps != null && (order.type === 'move' || routed)) {
    if (unit.isGeneral) return { error: 'Les généraux n\'ont pas de posture.' };
    if (!Array.isArray(raw.stanceSteps) || raw.stanceSteps.length > 8) return { error: 'Changements de posture invalides.' };
    steps = [];
    for (const s of raw.stanceSteps) {
      if (!s || !isInt(s.at) || s.at < 1 || !Array.isArray(raw.path) || s.at > raw.path.length || !hasStance(room, s.stance)) return { error: 'Changement de posture invalide.' };
      if (steps.length && s.at <= steps[steps.length - 1].at) return { error: 'Changements de posture dans le désordre.' };
      steps.push({ at: s.at, stance: s.stance });
    }
    if (!steps.length) steps = null;
  }
  if (order.type === 'move' || routed) {
    const path = raw.path;
    if (!Array.isArray(path) || path.length < 1 || path.length > (march ? MARCH_MAX_STEPS : 60)) return { error: 'Chemin invalide.' };
    let cur = room.nodeOf(unit), cost = 0;
    const out = [], cum = [];
    for (const step of path) {
      const s = room._step(step);
      if (!s) return { error: 'Chemin invalide.' };
      const k = rules.stepKey(s);
      if (!room._nodeAt(k) || !room.isStep(cur, k)) return { error: 'Chemin invalide.' };
      const c = room.stepCostNodes(unit, cur, k);
      if (!isFinite(c)) return { error: 'Chemin infranchissable.' };
      cost = rules.snap(cost + c);
      out.push(s);
      cum.push(cost);
      cur = k;
    }
    const fresh = (b) => b > 0 && b === unit.speedRemaining && rules.hasFullSpeed(unit);
    const fit = (b) => { let f = -1; cum.forEach((c, i) => { if (c <= b + 1e-9 || (i === 0 && fresh(b))) f = i + 1; }); return f; };
    const stepCost = S.stanceCost;
    if (march) {
      // the changes paid this turn are those on the part walked this turn
      // (in order: a change is paid when the walk still reaches it once paid; otherwise the walk stops just before it, so
      // the part walked never costs more than the speed left)
      let n = 0, fitted = 0;
      for (;;) {
        fitted = fit(Math.max(0, rules.snap(budget - n * stepCost)));
        const next = steps && steps[n];
        if (!next || next.at > fitted) break;
        if (fit(Math.max(0, rules.snap(budget - (n + 1) * stepCost))) >= next.at) { n++; continue; }
        fitted = next.at - 1;
        break;
      }
      budget = Math.max(0, rules.snap(budget - n * stepCost));
      if (fitted < 1) return { error: 'Pas assez de vitesse pour avancer ce tour.' };
      order.path = out.slice(0, fitted);
      if (fitted < out.length) order.marchRest = out.slice(fitted);
    } else {
      if (steps) budget = Math.max(0, rules.snap(budget - steps.length * stepCost));
      const minStep = out.length === 1 && fresh(budget);
      if (cost > budget + 1e-9 && !minStep) return { error: `Chemin trop long (coût ${cost}, vitesse ${budget}).` };
      order.path = out;
    }
    if (steps) order.stanceSteps = steps;
  }
  if (order.type === 'attack' || order.type === 'charge') {
    const target = typeof raw.targetId === 'string' ? room.findUnit(raw.targetId) : null;
    if (!target || target.playerId === playerId || target.q === null || !room.canSee(playerId, target)) return { error: 'Cible introuvable.' };
    if (room.areAllies(playerId, target.playerId)) return { error: 'Impossible d\'attaquer un allié.' };
    if (order.type === 'charge' && (unit.range || 1) > 1) return { error: 'Les tireurs ne chargent pas.' };
    order.targetId = target.id;
  } else if (order.type === 'motivate') {
    if (!unit.isGeneral) return { error: 'Seul un général peut motiver.' };
  }
  if (order.stance && raw.stanceAt != null) {
    if (!order.path || !isInt(raw.stanceAt) || raw.stanceAt < 1 || raw.stanceAt > order.path.length + (order.marchRest ? order.marchRest.length : 0)) return { error: 'Étape de changement de posture invalide.' };
    if (raw.stanceAt <= order.path.length) order.stanceAt = raw.stanceAt;
    else order.stanceAt = order.path.length;
  }
  if (order.type === 'hold' && !order.stance && order.facing == null && !order.ability && !order.unitAbility) return { order: null };
  return { order };
}

const simultaneous = {
  id: 'simultaneous',
  validateOrder,

  start(room) {
    room.turn = 1;
    room.manche = 1;
    room.initiativeRolls = {};
    room.turnOrder = alivePlayers(room).map(p => p.id);
    room.currentTurnIndex = 0;
    room.sim = null;
    beginRound(room, true);
  },

  currentPlayerId() { return null; },
  canAct() { return false; },
  endTurn() { return { newRound: false, fled: [] }; },
  settle() { return null; },

  commandPoints,

  setOrders(room, playerId, orders, replace = false) {
    const sim = ensureSim(room);
    const player = room.getPlayer(playerId);
    if (!player || player.isEliminated) return { error: 'Joueur éliminé.' };
    if (sim.committed[playerId]) return { error: 'Ordres déjà validés : annulez la validation pour les modifier.' };
    if (!orders || typeof orders !== 'object' || Array.isArray(orders)) return { error: 'Ordres invalides.' };
    const entries = Object.entries(orders);
    if (entries.length > 200) return { error: 'Trop d\'ordres.' };
    const next = replace ? {} : { ...(sim.orders[playerId] || {}) };
    for (const [unitId, raw] of entries) {
      const unit = player.units.find(u => u.id === unitId);
      if (!unit || unit.q === null) return { error: 'Unité introuvable.' };
      if (raw == null) { delete next[unitId]; continue; }
      const res = validateOrder(room, playerId, unit, raw);
      if (res.error) return res;
      if (res.order) next[unitId] = res.order; else delete next[unitId];
    }
    const max = commandPoints(room, playerId);
    const used = Object.keys(next).length;
    if (used > max) return { error: `Points de commandement insuffisants (${used}/${max}).` };
    sim.orders[playerId] = next;
    return { ok: true, orders: next, commandPoints: { max, used } };
  },

  commit(room, playerId, on = true) {
    const sim = ensureSim(room);
    const p = room.getPlayer(playerId);
    if (!p || p.isEliminated) return { error: 'Joueur éliminé.' };
    if (on) sim.committed[playerId] = true; else delete sim.committed[playerId];
    return { ok: true };
  },

  // When an absent (disconnected, uncommitted) player counts as ready: absentMs after the later of its
  // disconnection and the start of this planning
  absentReadyAt(room, p, absentMs) {
    const sim = ensureSim(room);
    if (p.isEliminated || p.connected !== false || !p.disconnectedAt || sim.committed[p.id]) return null;
    return Math.max(p.disconnectedAt, sim.planningStartsAt || 0) + absentMs;
  },

  // Living players who have not committed (absent players count as ready, see absentReadyAt)
  waiting(room, now, absentMs) {
    const sim = ensureSim(room);
    return alivePlayers(room).filter(p => {
      if (sim.committed[p.id]) return false;
      const at = simultaneous.absentReadyAt(room, p, absentMs);
      return at == null || now < at;
    }).map(p => p.id);
  },

  commitStatus(room) {
    const sim = ensureSim(room);
    const alive = alivePlayers(room).map(p => p.id);
    return { turn: room.turn, committed: alive.filter(id => sim.committed[id]), waiting: alive.filter(id => !sim.committed[id]) };
  },

  // Resolves the turn, then closes the round (captures, effects, scores, night, victory) and opens the next planning.
  resolve(room, seed) {
    const sim = ensureSim(room);
    const turn = room.turn;
    const start = {};
    const units = [];
    for (const p of room.players) for (const u of p.units) if (u.q !== null) units.push(u);
    for (const p of room.players) {
      const vis = room.getVisibleHexes(p.id);
      start[p.id] = units.filter(u => u.playerId === p.id || room.canSee(p.id, u, u.q, u.r, vis)).map(u => ({ ...room._slimUnit(u, room.getPlayer(u.playerId)), isMine: u.playerId === p.id }));
    }
    const all = units.map(u => room._slimUnit(u, room.getPlayer(u.playerId)));
    const res = resolveRules.resolveTurn(room, sim.orders, seed);
    updateMarches(room, sim.orders);

    if (room.phase === 'battle') {
      for (const p of alivePlayers(room)) room.onPlayerTurnEnd(p.id);
      for (const p of room.players) {
        for (const u of p.units) {
          u.hasMoved = false;
          u.hasAttacked = false;
          if (u.isGeneral) {
            u.hasUsedAbility = false;
            if (u.abilityCooldown > 0) u.abilityCooldown--;
          }
        }
      }
      room.turn++;
      room.manche = 1;
      room.activeEffects = room.activeEffects.map(e => ({ ...e, turnsLeft: e.turnsLeft - 1 })).filter(e => e.turnsLeft > 0);
      room._applyPassives();
      room.onRoundStart();
      room.turnOrder = alivePlayers(room).map(p => p.id);
    }
    if (room.phase === 'battle') beginRound(room, false);
    else { sim.orders = {}; sim.committed = {}; }
    return { turn, seed, start, startAll: all, ...res };
  },

  stateFor(room, playerId) {
    const sim = ensureSim(room);
    const status = simultaneous.commitStatus(room);
    // a player gets its own start / end (from its own playback), never the server's latest one
    const ownStart = playerId && sim.planningStartsFor && sim.planningStartsFor[playerId] != null ? sim.planningStartsFor[playerId] : null;
    const sec = room.settings.planningTimer;
    const ownEnd = sim.playback && playerId && sim.playback.ends && sim.playback.ends[playerId] != null ? sim.playback.ends[playerId] : null;
    const planning = {
      turn: room.turn,
      endsAt: ownStart != null ? (sec > 0 ? ownStart + sec * 1000 : null) : sim.planningEndsAt || null,
      startsAt: ownStart != null ? ownStart : sim.planningStartsAt || null,
      committed: status.committed,
      playbackEndsAt: sim.playback ? (ownEnd != null ? ownEnd : sim.playback.endsAt) : null,
    };
    const p = playerId && room.getPlayer(playerId);
    if (p) {
      const mine = (sim.orders && sim.orders[playerId]) || {};
      planning.myOrders = mine;
      planning.myCommitted = !!sim.committed[playerId];
      planning.commandPoints = { max: commandPoints(room, playerId), used: Object.keys(mine).length };
    }
    return { planning };
  },
};

module.exports = simultaneous;
