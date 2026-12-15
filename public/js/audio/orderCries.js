// Which cry answers an order the player sends (action + data as sent to the server): { name, unitId } or null.
// ctx: { unitById(id), prevOrder(unitId) } — prevOrder: the last simultaneous order sent for that unit this turn

const HEAVY = new Set(['phalange', 'cavalier_lourd', 'char']);
const LIGHT = new Set(['pietaille', 'archer', 'archer_elite', 'espion']);
export function rateFor(unit) {
  if (!unit) return 1;
  return HEAVY.has(unit.typeId) ? 0.88 : LIGHT.has(unit.typeId) ? 1.06 : 1;
}

const UNIT_CRY = { move_unit: 'move', attack_unit: 'attack', change_stance: 'stance', rotate_facing: 'turn', unit_build: 'work', unit_sabotage: 'work' };
const SOLO = new Set(['cry_motivate', 'cry_ability', 'cry_army']);

function named(kind, unitId, ctx) {
  const name = 'cry_' + kind;
  if (SOLO.has(name)) return { name, unitId };
  const u = unitId != null ? ctx.unitById(unitId) : null;
  return { name: u && u.isGeneral ? name + '_gen' : name, unitId };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function orderKind(order, prev) {
  if (!order) return null;
  prev = prev || {};
  if (same(order, prev)) return null;
  if ((order.type === 'attack' || order.type === 'charge') && !(order.type === prev.type && same(order.targetId, prev.targetId) && same(order.path, prev.path))) return 'attack';
  if (order.type === 'motivate' && prev.type !== 'motivate') return 'motivate';
  if (order.ability && !same(order.ability, prev.ability)) return 'ability';
  if (order.unitAbility && !same(order.unitAbility, prev.unitAbility)) return order.unitAbility.kind === 'vanish' ? null : 'work';
  if (!same(order.path, prev.path) || order.type !== prev.type) return 'move';
  if (!same(order.stance, prev.stance) || !same(order.stanceSteps, prev.stanceSteps) || !same(order.stanceAt, prev.stanceAt)) return 'stance';
  if (!same(order.facing, prev.facing)) return 'turn';
  return null;
}

export function cryFor(action, data, ctx) {
  data = data || {};
  if (UNIT_CRY[action]) {
    const id = action === 'attack_unit' ? data.attackerId : data.unitId;
    return named(UNIT_CRY[action], id, ctx);
  }
  if (action === 'motivate_unit') return named('motivate', data.generalId ?? null, ctx);
  if (action === 'use_ability') return { name: 'cry_ability', unitId: null };
  if (action === 'end_turn' || action === 'commit_orders') return { name: 'cry_army', unitId: null };
  if (action === 'set_orders') {
    const entries = Object.entries(data.orders || {});
    for (const [id, order] of entries) {
      const kind = orderKind(order, ctx.prevOrder(id));
      if (kind) return named(kind, id, ctx);
    }
  }
  return null;
}
