const test = require('node:test');
const assert = require('node:assert/strict');
const maps = require('../game/maps');
const { createHarness } = require('./helpers');
const { RULES } = require('../public/js/rules.js');

// What a player sees of a resolution decides how long its playback lasts and when its planning opens: what happens out
// of its sight (a hidden combat, enemies still marching) must not lengthen it
const P = RULES.simultaneous.playback;
const own = (ticks) => Math.max(P.minMs, ticks.reduce((s, tk) => s + P.tickMs + (tk.events.some((e) => e.k === 'combat') ? P.combatMs : 0), 0));

function registerWideMap() {
  const height = {};
  for (let q = 0; q < 30; q++) for (let r = 0; r < 9; r++) height[`${q},${r}`] = 0;
  const zone = (q0) => ({ tiles: Object.keys(height).filter((k) => { const q = +k.split(',')[0]; return q >= q0 && q <= q0 + 1; }) });
  maps.registerMap({ id: 'test-sim-hidden', name: 'Test caché', height, terrain: {}, segments: {}, zones: [zone(0), zone(28)], shuffleZones: false, objectives: [] });
}

test('simultané : la lecture et la planification de chacun ne dépendent que de ce qu\'il voit', async () => {
  registerWideMap();
  const h = createHarness({});
  const a = h.client('a');
  const b = h.client('b');
  await a.send('create_room', { playerName: 'Alice' });
  await b.send('join_room', { roomCode: a.session.roomCode, playerName: 'Bob' });
  await a.send('set_map', { mapId: 'test-sim-hidden' });
  await a.send('set_mode', { mode: 'simultaneous' });
  await a.send('set_settings', { settings: { planningTimer: 30 } });
  await a.send('select_general', { generalId: 'ou_ki' });
  await b.send('select_general', { generalId: 'mou_bu' });
  await a.send('start_game');
  for (const c of [a, b]) await c.send('submit_army', { units: [{ typeId: 'soldats', count: 1 }] });
  for (const c of [a, b]) {
    const ds = c.last('deployment_state');
    const tiles = ds.startingZone.tiles.slice().sort((x, y) => x.r - y.r || x.q - y.q);
    for (let i = 0; i < ds.units.length; i++) await c.send('place_unit', { unitId: ds.units[i].id, q: tiles[i * 2 + 2].q, r: tiles[i * 2 + 2].r });
  }
  await a.send('deployment_ready');
  await b.send('deployment_ready');

  // A holds, B marches far out of A's sight: B's playback is longer, A's must not be
  const bt = b.last('game_state').myUnits.find((u) => !u.isGeneral);
  await b.send('set_orders', { orders: { [bt.id]: { type: 'move', path: [[bt.q - 1, bt.r], [bt.q - 2, bt.r]] } }, turn: 1 });
  await a.send('commit_orders');
  await b.send('commit_orders');
  const rA = a.last('resolution'), rB = b.last('resolution');
  assert.ok(rA && rB);
  assert.equal(rA.durationMs, own(rA.ticks), 'A : durée de sa propre chronologie');
  assert.equal(rB.durationMs, own(rB.ticks), 'B : durée de sa propre chronologie');
  assert.ok(rA.durationMs < rB.durationMs, 'la marche cachée de B n\'allonge pas la lecture de A');
  const psA = a.last('planning_start'), psB = b.last('planning_start');
  assert.equal(psA.startsAt, h.clock.now() + rA.durationMs);
  assert.equal(psB.startsAt, h.clock.now() + rB.durationMs);
  assert.equal(psA.endsAt, psA.startsAt + 30000);
  const gsA = a.last('game_state');
  assert.equal(gsA.planning.startsAt, psA.startsAt, 'état de A : son propre début');
  assert.equal(gsA.planning.endsAt, psA.endsAt);
});
