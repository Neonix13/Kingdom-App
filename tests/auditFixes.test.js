const test = require('node:test');
const assert = require('node:assert/strict');
const GameRoom = require('../game/GameRoom');
const maps = require('../game/maps');
const sim = require('../game/turns/simultaneous');
const { resolveTurn } = require('../game/rules/resolve');
const { simRoom, put, units, parkGenerals, events } = require('./simHelpers');

function room3(players, settings = {}, mode = 'simultaneous') {
  const height = {};
  for (let q = 0; q < 14; q++) for (let r = 0; r < 12; r++) height[`${q},${r}`] = 0;
  const zone = (q0, r0) => ({ tiles: Object.keys(height).filter((k) => { const [q, r] = k.split(',').map(Number); return q >= q0 && q <= q0 + 1 && r >= r0 && r < r0 + 4; }) });
  maps.registerMap({ id: 'audit-3p', name: 'A3', height, terrain: { '7,2': 'forest' }, segments: {}, zones: [zone(0, 0), zone(12, 0), zone(6, 8)], shuffleZones: false, objectives: [] });
  const room = new GameRoom('A3', players[0].id, { mapId: 'audit-3p', mode });
  for (const p of players) { room.addPlayer(p.id, p.id); room.getPlayer(p.id).generalId = p.gen; if (p.flag) room.getPlayer(p.id).flag = p.flag; }
  assert.ok(room.setSettings(settings).ok);
  room.budget = 100000;
  room.startGame();
  for (const p of players) assert.ok(room.submitArmy(p.id, p.army).ok);
  room.startDeployment();
  for (const p of room.players) {
    p.units.forEach((u, j) => assert.ok(room.placeUnit(p.id, u.id, p.startingZone.tiles[j].q, p.startingZone.tiles[j].r).ok));
    assert.ok(room.setDeploymentReady(p.id).ok);
  }
  room.startBattle();
  return room;
}
const unitsOf = (room, pid) => { const p = room.getPlayer(pid); return { general: p.units.find((u) => u.isGeneral), troops: p.units.filter((u) => !u.isGeneral) }; };
const place = (room, u, q, r) => { u.q = q; u.r = r; room._rebuildUnitMap(); room._initUnitSpeedForTurn(u); };

test('embuscade : l\'unité prise en embuscade ne frappe pas sa cible', () => {
  const room = simRoom({ p0: [{ typeId: 'soldats', count: 1 }], p1: [{ typeId: 'soldats', count: 2 }] });
  parkGenerals(room);
  const A = units(room, 'p0').troops[0];
  const [T, H] = units(room, 'p1').troops;
  put(room, A, 4, 2); put(room, T, 6, 3); put(room, H, 7, 2);
  assert.ok(!room.canSee('p0', H), 'l\'embusqué doit être caché');
  const r = sim.setOrders(room, 'p0', { [A.id]: { type: 'attack', targetId: T.id, path: [[5, 2], [6, 2]] } });
  assert.ok(!r.error, r.error);
  const ev = events(resolveTurn(room, room.sim.orders, 7));
  const amb = ev.find((e) => e.k === 'ambush' && e.u === A.id);
  assert.ok(amb, 'embuscade attendue');
  const hit = ev.find((e) => e.k === 'combat' && e.t >= amb.t && e.log.attackerName === A.name && e.log.attackerPlayerId !== 'p1');
  assert.equal(hit, undefined, 'aucune frappe de l\'unité prise en embuscade');
});

test('mode par équipe : un allié à portée n\'empêche pas la fin de manche automatique', () => {
  const room = room3([
    { id: 'A', gen: 'ou_ki', army: [{ typeId: 'soldats', count: 1 }], flag: 'qin' },
    { id: 'B', gen: 'mou_bu', army: [{ typeId: 'soldats', count: 1 }], flag: 'qin' },
    { id: 'C', gen: 'ri_boku', army: [{ typeId: 'soldats', count: 1 }], flag: 'zhao' },
  ], { teamMode: true }, 'sequential');
  const A = unitsOf(room, 'A'), B = unitsOf(room, 'B'), C = unitsOf(room, 'C');
  place(room, A.general, 0, 0); place(room, A.troops[0], 5, 5);
  place(room, B.general, 0, 2); place(room, B.troops[0], 6, 5);
  place(room, C.general, 13, 11); place(room, C.troops[0], 13, 9);
  for (const u of [...A.troops, A.general]) { u.speedRemaining = 0; u.hasAttacked = false; }
  assert.ok(room.areAllies('A', 'B'));
  assert.ok(!room.unitsAbleToAct('A').includes(A.troops[0].id), 'le soldat à côté d\'un allié ne peut rien faire');
});

test('ralliement : une unité ne frappe pas une cible qui vient de passer dans son camp', () => {
  let checked = 0;
  for (let seed = 1; seed < 200 && !checked; seed++) {
    const room = room3([
      { id: 'A', gen: 'gai_mou', army: [{ typeId: 'archer', count: 1 }] },
      { id: 'B', gen: 'mou_bu', army: [{ typeId: 'soldats', count: 1 }] },
      { id: 'C', gen: 'ou_ki', army: [{ typeId: 'soldats', count: 1 }] },
    ]);
    const A = unitsOf(room, 'A'), B = unitsOf(room, 'B'), C = unitsOf(room, 'C');
    place(room, A.general, 5, 5); place(room, A.troops[0], 4, 5);
    place(room, B.general, 13, 0); place(room, B.troops[0], 12, 0);
    place(room, C.troops[0], 6, 6);
    const cp = room.getPlayer('C');
    cp.units = cp.units.filter((u) => !u.isGeneral); room._rebuildUnitMap();
    room._loseGeneral(cp);
    const stray = C.troops[0];
    for (const p of room.players) for (const u of p.units) room._initUnitSpeedForTurn(u);
    room.sim.orders = {};
    assert.ok(!sim.setOrders(room, 'A', { [A.general.id]: { type: 'motivate' }, [A.troops[0].id]: { type: 'attack', targetId: stray.id } }).error);
    const ev = events(resolveTurn(room, room.sim.orders, seed));
    const mot = ev.find((e) => e.k === 'motivate');
    if (!mot || !mot.success || !mot.rallied) continue;
    checked++;
    assert.equal(stray.playerId, 'A');
    assert.equal(ev.find((e) => e.k === 'combat' && e.log.targetPlayerId === 'A'), undefined, 'aucun tir sur sa propre unité');
  }
  assert.ok(checked, 'aucune graine ne donne de ralliement réussi');
});

test('marche avec changement de posture à l\'étape 3 : la marche continue après le premier tour', () => {
  const room = simRoom();
  parkGenerals(room);
  const A = units(room, 'p0').troops[0], E = units(room, 'p1').troops[0];
  put(room, A, 1, 4); put(room, E, 12, 8);
  const route = [[2, 4], [3, 4], [4, 4], [5, 4], [6, 4], [7, 4], [8, 4]];
  const r = sim.setOrders(room, 'p0', { [A.id]: { type: 'move', march: true, path: route, stanceSteps: [{ at: 3, stance: 'defense_combat' }] } });
  assert.ok(!r.error, r.error);
  room.turns.resolve(room, 1);
  assert.ok(A.march, 'la marche doit continuer');
});

test('capacité sur une armée ennemie : une armée alliée est refusée', () => {
  const room = room3([
    { id: 'A', gen: 'mou_bu', army: [{ typeId: 'soldats', count: 1 }], flag: 'qin' },
    { id: 'B', gen: 'ou_ki', army: [{ typeId: 'soldats', count: 1 }], flag: 'qin' },
    { id: 'C', gen: 'ri_boku', army: [{ typeId: 'soldats', count: 1 }], flag: 'zhao' },
  ], { teamMode: true });
  const gen = unitsOf(room, 'A').general;
  if (!gen.activeAbility || gen.activeAbility.target !== 'enemy_army') return;
  const r = sim.setOrders(room, 'A', { [gen.id]: { type: 'hold', ability: { targetId: 'B' } } });
  assert.ok(r.error, 'la capacité ne doit pas viser un allié');
  assert.ok(!sim.setOrders(room, 'A', { [gen.id]: { type: 'hold', ability: { targetId: 'C' } } }).error);
});

test('capacité d\'Ou Ki : le moral d\'une armée alliée en infériorité ne baisse pas', () => {
  const room = room3([
    { id: 'A', gen: 'ou_ki', army: [{ typeId: 'soldats', count: 3 }], flag: 'qin' },
    { id: 'B', gen: 'mou_bu', army: [{ typeId: 'soldats', count: 1 }], flag: 'qin' },
    { id: 'C', gen: 'ri_boku', army: [{ typeId: 'soldats', count: 1 }], flag: 'zhao' },
  ], { teamMode: true }, 'sequential');
  const ally = unitsOf(room, 'B').troops[0], foe = unitsOf(room, 'C').troops[0];
  const allyMorale = ally.morale, foeMorale = foe.morale;
  room.currentPlayerIndex = room.players.findIndex((p) => p.id === 'A');
  const r = room.useGeneralAbility('A');
  assert.ok(!r.error, r.error);
  assert.equal(ally.morale, allyMorale, 'allié épargné');
  assert.equal(foe.morale, foeMorale - 1, 'ennemi touché');
});
