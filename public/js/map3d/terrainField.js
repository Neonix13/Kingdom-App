// Pure helpers for the organic board ground (world.js): domain warp, level-aware height blur and crack-free local
// refinement. No three.js import, so they run under Node in the tests.
import { makeNoise2D } from './noise.js';

// Smooth 2D displacement field, |d| <= amp: two octaves of noise per component, rescaled when longer than amp
export function makeWarp(seed, { amp = 0.22, wavelength = 1.25 } = {}) {
  const nx = makeNoise2D(seed), nz = makeNoise2D(seed + 101);
  const f1 = 1 / wavelength, f2 = 2 / wavelength;
  return (x, z) => {
    let dx = 0.7 * nx(x * f1, z * f1) + 0.3 * nx(x * f2 + 31.7, z * f2 - 12.3);
    let dz = 0.7 * nz(x * f1, z * f1) + 0.3 * nz(x * f2 - 8.1, z * f2 + 44.9);
    dx *= amp; dz *= amp;
    const l = Math.hypot(dx, dz);
    if (l > amp) { dx *= amp / l; dz *= amp / l; }
    return [dx, dz];
  };
}

// Separable Gaussian blur of a GW x GH grid that ignores samples more than maxDiff away from the centre cell:
// each side of a cliff keeps its own level, smaller steps blend into slopes. wgt: 0 for cells with no data.
export function blurLevels(src, wgt, GW, GH, R, sig, maxDiff) {
  const ker = [];
  for (let k = -R; k <= R; k++) ker.push(Math.exp(-(k * k) / (2 * sig * sig)));
  const tmp = new Float32Array(GW * GH), out = new Float32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const c = j * GW + i, ref = src[c];
    let sv = 0, sw = 0;
    for (let k = -R; k <= R; k++) {
      const ii = i + k;
      if (ii < 0 || ii >= GW) continue;
      const g = j * GW + ii;
      if (wgt[c] && Math.abs(src[g] - ref) > maxDiff) continue;
      const w = ker[k + R] * wgt[g];
      sv += src[g] * w; sw += w;
    }
    tmp[c] = sw > 1e-6 ? sv / sw : ref;
  }
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const c = j * GW + i, ref = src[c];
    let sv = 0, sw = 0;
    for (let k = -R; k <= R; k++) {
      const jj = j + k;
      if (jj < 0 || jj >= GH) continue;
      const g = jj * GW + i;
      if (Math.abs(src[g] - ref) > maxDiff) continue;
      sv += tmp[g] * ker[k + R]; sw += ker[k + R];
    }
    out[c] = sw > 1e-6 ? sv / sw : tmp[c];
  }
  return out;
}

// Splits the triangles for which want(a, b, c) is true in four; a neighbour sharing a split edge is split in two or
// three along it, so no vertex is left in the middle of another triangle's edge (no cracks). Winding is kept.
// midpoint(a, b) returns the index of the (shared) midpoint vertex of edge a-b.
export function refineWhere(indices, want, midpoint) {
  const ek = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const marked = new Set();
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    if (want(a, b, c)) { marked.add(ek(a, b)); marked.add(ek(b, c)); marked.add(ek(c, a)); }
  }
  const out = [];
  for (let t = 0; t < indices.length; t += 3) {
    const v = [indices[t], indices[t + 1], indices[t + 2]];
    const m = [marked.has(ek(v[0], v[1])), marked.has(ek(v[1], v[2])), marked.has(ek(v[2], v[0]))];
    const n = m[0] + m[1] + m[2];
    if (n === 0) { out.push(v[0], v[1], v[2]); continue; }
    if (n === 3) {
      const ab = midpoint(v[0], v[1]), bc = midpoint(v[1], v[2]), ca = midpoint(v[2], v[0]);
      out.push(v[0], ab, ca, ab, v[1], bc, ca, bc, v[2], ab, bc, ca);
      continue;
    }
    // rotate so that edge a-b is marked (one edge) or edge c-a is the unmarked one (two edges)
    let r = 0;
    if (n === 1) r = m.indexOf(true);
    else r = (m.indexOf(false) + 1) % 3;
    const a = v[r], b = v[(r + 1) % 3], c = v[(r + 2) % 3];
    if (n === 1) {
      const ab = midpoint(a, b);
      out.push(a, ab, c, ab, b, c);
    } else {
      const ab = midpoint(a, b), bc = midpoint(b, c);
      out.push(ab, b, bc, a, ab, bc, a, bc, c);
    }
  }
  return out;
}

// Smoothing by diffusion on a GW x GH grid that never flows across a barrier: barrierX[g] blocks g <-> g+1,
// barrierZ[g] blocks g <-> g+GW (cliffs of any height stay sharp, open ground rounds off). wgt: 0 for cells with no
// data, which neither give nor take. Spread after n iterations ~ sqrt(2 * lambda * n) cells per axis.
export function diffuseWithBarriers(src, wgt, GW, GH, barrierX, barrierZ, iterations, lambda = 0.25) {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  for (let it = 0; it < iterations; it++) {
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const g = j * GW + i;
      if (!wgt[g]) { b[g] = a[g]; continue; }
      let d = 0;
      if (i > 0 && wgt[g - 1] && !barrierX[g - 1]) d += a[g - 1] - a[g];
      if (i < GW - 1 && wgt[g + 1] && !barrierX[g]) d += a[g + 1] - a[g];
      if (j > 0 && wgt[g - GW] && !barrierZ[g - GW]) d += a[g - GW] - a[g];
      if (j < GH - 1 && wgt[g + GW] && !barrierZ[g]) d += a[g + GW] - a[g];
      b[g] = a[g] + lambda * d;
    }
    const t = a; a = b; b = t;
  }
  return a;
}

// How much of the slope smoothing applies at a distance d (in hexes) from the nearest hex centre: none at the centre,
// where units stand at the rule level, full from just past mid-radius
export function slopeCorrectionWeight(d) {
  const t = Math.min(1, Math.max(0, (d - 0.2) / 0.35));
  return t * t * (3 - 2 * t);
}
