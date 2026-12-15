const test = require('node:test');
const assert = require('node:assert');

const load = () => import('../public/js/audio/orderCries.js');
const units = {
  u1: { id: 'u1', typeId: 'soldats' },
  g1: { id: 'g1', isGeneral: true, typeId: 'general' },
};
const ctx = (prev = {}) => ({ unitById: (id) => units[id], prevOrder: (id) => prev[id] || null });

test('classic actions: one cry each, for the unit that acts', async () => {
  const { cryFor } = await load();
  const c = ctx();
  assert.deepStrictEqual(cryFor('move_unit', { unitId: 'u1' }, c), { name: 'cry_move', unitId: 'u1' });
  assert.deepStrictEqual(cryFor('attack_unit', { attackerId: 'u1', unitId: 'u1' }, c), { name: 'cry_attack', unitId: 'u1' });
  assert.strictEqual(cryFor('change_stance', { unitId: 'u1' }, c).name, 'cry_stance');
  assert.strictEqual(cryFor('rotate_facing', { unitId: 'u1' }, c).name, 'cry_turn');
  assert.strictEqual(cryFor('unit_build', { unitId: 'u1' }, c).name, 'cry_work');
  assert.strictEqual(cryFor('unit_sabotage', { unitId: 'u1' }, c).name, 'cry_work');
});

test('a general shouts alone', async () => {
  const { cryFor } = await load();
  const c = ctx();
  assert.strictEqual(cryFor('move_unit', { unitId: 'g1' }, c).name, 'cry_move_gen');
  assert.strictEqual(cryFor('attack_unit', { attackerId: 'g1' }, c).name, 'cry_attack_gen');
  assert.strictEqual(cryFor('change_stance', { unitId: 'g1' }, c).name, 'cry_stance_gen');
  assert.strictEqual(cryFor('rotate_facing', { unitId: 'g1' }, c).name, 'cry_turn_gen');
  assert.strictEqual(cryFor('motivate_unit', { generalId: 'g1' }, c).name, 'cry_motivate');
  assert.deepStrictEqual(cryFor('use_ability', { targetId: 'p2' }, c), { name: 'cry_ability', unitId: null });
});

test('vanishing is silent, unrelated actions too', async () => {
  const { cryFor } = await load();
  const c = ctx();
  assert.strictEqual(cryFor('unit_vanish', { unitId: 'u1' }, c), null);
  for (const a of ['ping', 'chat_message', 'tick', 'cancel_march', 'place_unit', 'leave_room']) assert.strictEqual(cryFor(a, { unitId: 'u1' }, c), null, a);
});

test('ending the turn: the whole army', async () => {
  const { cryFor } = await load();
  assert.deepStrictEqual(cryFor('end_turn', {}, ctx()), { name: 'cry_army', unitId: null });
  assert.deepStrictEqual(cryFor('commit_orders', {}, ctx()), { name: 'cry_army', unitId: null });
});

test('simultaneous orders: the cry follows what changed', async () => {
  const { cryFor } = await load();
  const so = (order, prev) => cryFor('set_orders', { orders: { u1: order }, turn: 3 }, ctx({ u1: prev }));
  assert.strictEqual(so(null, { type: 'move', path: [[1, 1]] }), null);
  assert.strictEqual(so({ type: 'move', path: [[1, 1]] }, { type: 'move', path: [[1, 1]] }), null);
  assert.strictEqual(so({ type: 'attack', targetId: 'e1' }).name, 'cry_attack');
  assert.strictEqual(so({ type: 'charge', targetId: 'e1', path: [[1, 1]] }).name, 'cry_attack');
  assert.strictEqual(so({ type: 'motivate' }).name, 'cry_motivate');
  assert.strictEqual(so({ type: 'move', path: [[1, 1]], ability: {} }, { type: 'move', path: [[1, 1]] }).name, 'cry_ability');
  assert.strictEqual(so({ type: 'move', path: [[1, 1], [1, 2]] }, { type: 'move', path: [[1, 1]] }).name, 'cry_move');
  assert.strictEqual(so({ type: 'move', path: [[1, 1]], stance: 'defense' }, { type: 'move', path: [[1, 1]] }).name, 'cry_stance');
  assert.strictEqual(so({ type: 'hold', stanceSteps: [{ at: 1, stance: 'repos' }] }, { type: 'hold' }).name, 'cry_stance');
  assert.strictEqual(so({ type: 'move', path: [[1, 1]], facing: 2 }, { type: 'move', path: [[1, 1]] }).name, 'cry_turn');
  assert.strictEqual(so({ type: 'hold', unitAbility: { kind: 'build', build: 'echelle' } }, { type: 'hold' }).name, 'cry_work');
  assert.strictEqual(so({ type: 'hold', unitAbility: { kind: 'vanish' } }, { type: 'hold' }), null);
});

test('an unknown unit still gets a troop cry', async () => {
  const { cryFor } = await load();
  assert.deepStrictEqual(cryFor('move_unit', { unitId: 'zz' }, ctx()), { name: 'cry_move', unitId: 'zz' });
});

test('voice pitch by unit: heavy deeper, light higher', async () => {
  const { rateFor } = await load();
  for (const t of ['phalange', 'cavalier_lourd', 'char']) assert.strictEqual(rateFor({ typeId: t }), 0.88, t);
  for (const t of ['pietaille', 'archer', 'archer_elite', 'espion']) assert.strictEqual(rateFor({ typeId: t }), 1.06, t);
  assert.strictEqual(rateFor({ typeId: 'soldats' }), 1);
  assert.strictEqual(rateFor(undefined), 1);
});
