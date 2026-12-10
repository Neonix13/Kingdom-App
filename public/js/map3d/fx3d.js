// Combat effects: GPU particles in two recycled pools (soft dust and debris blended normally, sparks and the general's
// aura added as light). A particle is written once when spawned; its motion (velocity, gravity, drag), growth and
// fade are computed in the vertex shader from its birth time, so the cost per frame is one draw per pool.
//
// const fx = createCombatFx(world)
//   fx.impact(x, y, z, { ranged, killed, delay })   melee: sparks + dust; ranged: dust puffs; killed: bigger burst
//   fx.aura(x, y, z, color, { delay })                golden motes rising around a motivating general
//   fx.dust(x, y, z, { amount, spread, delay })       dust kicked up (charges, cavalry on the move)
//   fx.trail(getPos, seconds)                         dust behind a moving formation, getPos() -> {x, y, z} | null
import * as THREE from 'three';
import { G } from './shaderPatches.js';

const N = 3000;

function makePool(additive) {
  const geo = new THREE.BufferGeometry();
  const attr = (n) => new THREE.BufferAttribute(new Float32Array(N * n), n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr(3));
  geo.setAttribute('aVel', attr(3));
  geo.setAttribute('aColor', attr(4));
  geo.setAttribute('aTime', attr(4)); // birth, life, gravity, drag
  geo.setAttribute('aSize', attr(2)); // start, end (world units)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: G.uTime, uPx: { value: 400 } },
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uPx;
      attribute vec3 aVel;
      attribute vec4 aColor;
      attribute vec4 aTime;
      attribute vec2 aSize;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float age = uTime - aTime.x;
        float k = age / max( aTime.y, 1e-3 );
        if ( age < 0.0 || k > 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); gl_PointSize = 0.0; return; }
        // drag d: velocity decays as exp(-d t); its integral gives the distance travelled
        float d = aTime.w;
        float travel = d > 0.0 ? ( 1.0 - exp( -d * age ) ) / d : age;
        vec3 p = position + aVel * travel + vec3( 0.0, -0.5 * aTime.z * age * age, 0.0 );
        vec4 mv = modelViewMatrix * vec4( p, 1.0 );
        gl_Position = projectionMatrix * mv;
        gl_PointSize = mix( aSize.x, aSize.y, sqrt( k ) ) * uPx / max( -mv.z, 0.1 );
        vColor = aColor.rgb;
        vAlpha = smoothstep( 0.0, 0.08, k ) * ( 1.0 - k * k ) * aColor.a;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float r = length( gl_PointCoord - 0.5 ) * 2.0;
        float a = ( 1.0 - smoothstep( 0.35, 1.0, r ) ) * vAlpha;
        if ( a < 0.01 ) discard;
        gl_FragColor = vec4( vColor, a );
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 3;
  return { points, geo, mat, next: 0 };
}

export function createCombatFx(world) {
  const soft = makePool(false), glow = makePool(true);
  world.scene.add(soft.points, glow.points);
  const now = () => G.uTime.value;
  const trails = [];

  function emit(pool, { x, y, z, vx, vy, vz, r, g, b, a: alpha = 1, delay = 0, life, grav = 0, drag = 0, s0, s1 }) {
    const i = pool.next;
    pool.next = (pool.next + 1) % N;
    const a = pool.geo.attributes;
    a.position.setXYZ(i, x, y, z);
    a.aVel.setXYZ(i, vx, vy, vz);
    a.aColor.setXYZW(i, r, g, b, alpha);
    a.aTime.setXYZW(i, now() + delay, life, grav, drag);
    a.aSize.setXY(i, s0, s1);
    for (const k of ['position', 'aVel', 'aColor', 'aTime', 'aSize']) a[k].needsUpdate = true;
  }
  const rnd = (a, b) => a + Math.random() * (b - a);
  const dir = () => { const t = Math.random() * Math.PI * 2; return [Math.cos(t), Math.sin(t)]; };

  function dust(x, y, z, { amount = 10, spread = 0.25, delay = 0, tint = 1 } = {}) {
    for (let i = 0; i < amount; i++) {
      const [c, s] = dir(), sp = rnd(0.2, 0.7);
      const shade = rnd(0.78, 1.0) * tint;
      emit(soft, {
        x: x + c * rnd(0, spread), y: y + rnd(0, 0.05), z: z + s * rnd(0, spread),
        vx: c * sp, vy: rnd(0.15, 0.45), vz: s * sp,
        r: 0.3 * shade, g: 0.25 * shade, b: 0.18 * shade,
        delay: delay + rnd(0, 0.12), life: rnd(1.1, 2.0), grav: -0.05, drag: 2.2, s0: rnd(0.1, 0.16), s1: rnd(0.35, 0.6), a: 0.4,
      });
    }
  }
  function sparks(x, y, z, { amount = 14, delay = 0 } = {}) {
    for (let i = 0; i < amount; i++) {
      const [c, s] = dir(), sp = rnd(1.2, 2.6);
      emit(glow, {
        x, y, z, vx: c * sp, vy: rnd(0.6, 1.8), vz: s * sp,
        r: 1.0, g: rnd(0.55, 0.8), b: rnd(0.2, 0.35),
        delay: delay + rnd(0, 0.06), life: rnd(0.22, 0.45), grav: 6, drag: 1.5, s0: 0.05, s1: 0.015,
      });
    }
  }
  function debris(x, y, z, { amount = 10, delay = 0 } = {}) {
    for (let i = 0; i < amount; i++) {
      const [c, s] = dir(), sp = rnd(0.5, 1.3);
      const shade = rnd(0.35, 0.55);
      emit(soft, {
        x, y: y + 0.05, z, vx: c * sp, vy: rnd(0.8, 1.6), vz: s * sp,
        r: shade, g: shade * 0.9, b: shade * 0.8,
        delay: delay + rnd(0, 0.08), life: rnd(0.5, 0.8), grav: 5, drag: 0.6, s0: 0.05, s1: 0.04,
      });
    }
  }

  const api = {
    impact(x, y, z, { ranged = false, killed = false, delay = 0 } = {}) {
      if (ranged) dust(x, y, z, { amount: killed ? 18 : 8, spread: 0.35, delay });
      else {
        sparks(x, y + 0.25, z, { delay });
        dust(x, y, z, { amount: 12, spread: 0.3, delay });
      }
      if (killed) { dust(x, y, z, { amount: 24, spread: 0.45, delay: delay + 0.15, tint: 0.9 }); debris(x, y, z, { delay: delay + 0.1 }); }
    },
    aura(x, y, z, color = 0xffd36a, { delay = 0 } = {}) {
      const c = new THREE.Color(color);
      for (let i = 0; i < 46; i++) {
        const [cs, sn] = dir(), rad = rnd(0.25, 0.7);
        emit(glow, {
          x: x + cs * rad, y: y + rnd(0, 0.2), z: z + sn * rad,
          vx: -cs * 0.08, vy: rnd(0.35, 0.8), vz: -sn * 0.08,
          r: c.r, g: c.g, b: c.b,
          delay: delay + rnd(0, 0.9), life: rnd(1.0, 1.6), grav: -0.1, drag: 0.4, s0: rnd(0.05, 0.08), s1: 0.02,
        });
      }
    },
    dust,
    trail(getPos, seconds) { trails.push({ getPos, until: now() + seconds, nextAt: 0 }); },
    update() {
      const cam = world.camera, size = new THREE.Vector2();
      world.renderer.getDrawingBufferSize(size);
      const px = size.y * 0.5 / Math.tan(THREE.MathUtils.degToRad(cam.fov) * 0.5);
      soft.mat.uniforms.uPx.value = glow.mat.uniforms.uPx.value = px;
      const t = now();
      for (let i = trails.length - 1; i >= 0; i--) {
        const tr = trails[i];
        if (t > tr.until) { trails.splice(i, 1); continue; }
        if (t < tr.nextAt) continue;
        tr.nextAt = t + 0.09;
        const p = tr.getPos();
        if (p) dust(p.x, p.y, p.z, { amount: 3, spread: 0.35, tint: 0.95 });
      }
    },
  };
  world.frameHooks.push(() => api.update());
  return api;
}
