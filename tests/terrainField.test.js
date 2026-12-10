const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'map3d', 'terrainField.js')).href);

test('makeWarp reste dans son amplitude', async () => {
  const { makeWarp } = await load();
  const w = makeWarp(7, { amp: 0.22 });
  let maxSeen = 0;
  for (let i = 0; i < 2000; i++) {
    const [dx, dz] = w(i * 0.37, i * 0.91);
    const d = Math.hypot(dx, dz);
    assert.ok(d <= 0.22 + 1e-9, `déplacement ${d}`);
    maxSeen = Math.max(maxSeen, d);
  }
  assert.ok(maxSeen > 0.08, 'la déformation ne doit pas être nulle');
});

function row(values) {
  const a = new Float32Array(values.length);
  values.forEach((v, i) => { a[i] = v; });
  return a;
}

test('blurLevels garde une falaise et adoucit une marche', async () => {
  const { blurLevels } = await load();
  const N = 40;
  const one = new Float32Array(N).fill(1);
  const cliff = blurLevels(row(Array.from({ length: N }, (_, i) => (i < 20 ? 0 : 1.2))), one, N, 1, 10, 3.2, 0.9);
  assert.ok(Math.abs(cliff[19] - 0) < 0.05 && Math.abs(cliff[20] - 1.2) < 0.05, `falaise ${cliff[19]} ${cliff[20]}`);
  const step = blurLevels(row(Array.from({ length: N }, (_, i) => (i < 20 ? 0 : 0.6))), one, N, 1, 10, 3.2, 0.9);
  assert.ok(step[19] > 0.1 && step[20] < 0.5, `marche ${step[19]} ${step[20]}`);
});

test('centerLevels : le centre d\'une case sur une pente reste à son niveau', async () => {
  const { blurLevels } = await load();
  const W = 16, steps = 5, N = W * steps;
  const one = new Float32Array(N).fill(1);
  const out = blurLevels(row(Array.from({ length: N }, (_, i) => Math.floor(i / W) * 0.6)), one, N, 1, 10, 3.2, 0.9);
  for (let s = 1; s < steps - 1; s++) {
    const c = s * W + W / 2;
    assert.ok(Math.abs(out[c] - s * 0.6) <= 0.15, `marche ${s} : ${out[c]}`);
  }
});

test('refineWhere ne laisse aucune arête en T', async () => {
  const { refineWhere } = await load();
  // bande de 4 triangles sur les sommets 0..5 (0-1-2 / 1-3-2 / 2-3-4 / 3-5-4)
  const tris = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4];
  let next = 6;
  const mids = new Map();
  const midOf = new Map();
  const midpoint = (a, b) => {
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!mids.has(k)) { mids.set(k, next); midOf.set(next, [a, b]); next++; }
    return mids.get(k);
  };
  const out = refineWhere(tris, (a) => a === 0, midpoint);
  assert.ok(out.length > tris.length, 'le premier triangle doit être coupé');
  const edgeCount = new Map();
  for (let t = 0; t < out.length; t += 3) {
    for (const [a, b] of [[out[t], out[t + 1]], [out[t + 1], out[t + 2]], [out[t + 2], out[t]]]) {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
      // une arête qui a un milieu créé ne doit plus exister entière : elle laisserait un sommet en T
      assert.ok(!mids.has(k), `arête ${k} encore entière alors que son milieu existe`);
    }
  }
  for (const [k, n] of edgeCount) assert.ok(n <= 2, `arête ${k} partagée par ${n} triangles`);
});

test('diffuseWithBarriers : une falaise d\'un niveau reste nette, une marche sans barrière s\'adoucit', async () => {
  const { diffuseWithBarriers } = await load();
  const N = 40;
  const src = row(Array.from({ length: N }, (_, i) => (i < 20 ? 0 : 0.6)));
  const one = new Float32Array(N).fill(1);
  const bx = new Uint8Array(N);
  bx[19] = 1; // barrière entre les cellules 19 et 20
  const cliff = diffuseWithBarriers(src, one, N, 1, bx, new Uint8Array(N), 20, 0.25);
  assert.ok(Math.abs(cliff[19]) < 0.01 && Math.abs(cliff[20] - 0.6) < 0.01, `falaise ${cliff[19]} ${cliff[20]}`);
  const slope = diffuseWithBarriers(src, one, N, 1, new Uint8Array(N), new Uint8Array(N), 20, 0.25);
  assert.ok(slope[19] > 0.1 && slope[20] < 0.5, `pente ${slope[19]} ${slope[20]}`);
});

test('centre d\'une case isolée en hauteur : reste à son niveau après lissage (±0,15)', async () => {
  const { diffuseWithBarriers, slopeCorrectionWeight } = await load();
  // coupe à travers une case de niveau 1 (0,6) entourée de niveau 0, cellules de 1/4 de case, centre en 40
  const N = 81, C = 40, cell = 0.25;
  const base = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const d = Math.abs(i - C) * cell; // distance au centre, en cases
    base[i] = d <= 0.15 ? 0.6 : d <= 1 ? 0.6 - 0.3 * (d - 0.15) / 0.85 : d <= 1.85 ? 0.3 - 0.3 * (d - 1) / 0.85 : 0;
  }
  const one = new Float32Array(N).fill(1);
  const smooth = diffuseWithBarriers(base, one, N, 1, new Uint8Array(N), new Uint8Array(N), 24, 0.25);
  const out = base.map((v, i) => v + (smooth[i] - v) * slopeCorrectionWeight(Math.abs(i - C) * cell));
  assert.ok(Math.abs(out[C] - 0.6) <= 0.15, `centre ${out[C]}`);
  assert.ok(slopeCorrectionWeight(0.9) > 0.9, 'le bord de la case reste lissé');
});
