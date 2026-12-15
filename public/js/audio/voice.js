// Shouted soldier voices (formant synthesis): one voice = a buzzing glottal source and an aspirated breath through
// four vowel formants, with a consonant onset; a troop = several voices out of step, pitches and tracts apart.
// Syllables: ha, he, sha, hei (e → i), hm (closed grunt), wo (u → o → a, a rallying call)

// formants [frequency, bandwidth, gain] at the start and the end of the vowel
const VOWELS = {
  a: [[820, 90, 1], [1250, 100, 0.55], [2600, 130, 0.3], [3500, 170, 0.16]],
  e: [[520, 80, 1], [1350, 110, 0.5], [2500, 130, 0.28], [3400, 170, 0.14]],
  i: [[360, 70, 1], [2150, 120, 0.42], [2900, 140, 0.25], [3600, 170, 0.12]],
  u: [[360, 70, 1], [780, 90, 0.4], [2400, 130, 0.12], [3300, 170, 0.06]],
  o: [[560, 80, 1], [950, 90, 0.5], [2450, 130, 0.18], [3350, 170, 0.08]],
  m: [[260, 60, 1], [1000, 200, 0.08], [2300, 200, 0.03], [3300, 200, 0.02]],
};
const SYL = {
  ha: { onset: 'h', path: ['a', 'a'] },
  he: { onset: 'h', path: ['e', 'e'] },
  sha: { onset: 'sh', path: ['a', 'a'] },
  hei: { onset: 'h', path: ['e', 'i'] },
  hm: { onset: 'h', path: ['m', 'm'] },
  wo: { onset: null, path: ['u', 'o', 'a'] },
};

let clipCurve = null;
function drive(k, amount) {
  if (!clipCurve) {
    clipCurve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; clipCurve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2); }
  }
  const pre = k.g(amount), ws = k.ctx.createWaveShaper();
  ws.curve = clipCurve;
  pre.connect(ws);
  return { input: pre, output: ws };
}

// o: { syl, f0, dur, amp, dest, tract (formant scale, ~1), drive (0.5 soft .. 3 rough), breath }
export function shout(k, t, o) {
  const s = SYL[o.syl] || SYL.ha;
  const dur = o.dur, f0 = o.f0, tract = o.tract || 1;
  const onset = s.onset === 'sh' ? 0.085 : s.onset === 'h' ? 0.045 : 0.015;
  const v0 = t + onset, end = v0 + dur;

  // formant bank (shared by the voice and the breath)
  const bankIn = k.g(1), bankOut = k.g(1);
  bankOut.connect(o.dest || k.out);
  const path = s.path.map((v) => VOWELS[v]);
  for (let i = 0; i < 4; i++) {
    const [f, bw, gn] = path[0][i];
    const bp = k.f('bandpass', f * tract, (f * tract) / bw);
    const g = k.g(gn * (1 + i * 0.6));
    for (let p = 1; p < path.length; p++) {
      const tp = v0 + dur * (p / (path.length - 1)) * 0.8;
      bp.frequency.linearRampToValueAtTime(path[p][i][0] * tract, tp);
      g.gain.linearRampToValueAtTime(path[p][i][2] * (1 + i * 0.6), tp);
    }
    bankIn.connect(bp); bp.connect(g); g.connect(bankOut);
  }

  // glottal source: rises into the shout, falls at its end; a little jitter
  const osc = k.ctx.createOscillator();
  osc.type = 'sawtooth';
  const n = 64, curve = new Float32Array(n);
  let jit = 0;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    jit += 0.35 * (k.r(-1, 1) * 0.03 - jit);
    const contour = x < 0.15 ? 0.88 + 0.22 * (x / 0.15) : 1.1 - 0.32 * Math.pow((x - 0.15) / 0.85, 1.6);
    curve[i] = f0 * contour * (1 + jit);
  }
  osc.frequency.setValueCurveAtTime(curve, v0, dur);
  const d = drive(k, o.drive ?? 1.2);
  const venv = k.g(0);
  venv.gain.setValueAtTime(0, v0);
  venv.gain.linearRampToValueAtTime(o.amp ?? 1, v0 + 0.03);
  venv.gain.setValueAtTime(o.amp ?? 1, v0 + dur * 0.55);
  venv.gain.linearRampToValueAtTime(0, end);
  osc.connect(d.input); d.output.connect(venv); venv.connect(bankIn);
  osc.start(v0); osc.stop(end + 0.05);

  // breath: the aspirated onset, then a little air under the voice
  const breath = o.breath ?? 0.25;
  if (s.onset === 'h') k.burst(t, { type: 'white', filt: [['highpass', 400, 0.7]], a: 0.015, hold: onset - 0.015, d: 0.05, amp: (o.amp ?? 1) * 0.5, dest: bankIn });
  k.burst(v0, { type: 'white', filt: [['highpass', 600, 0.7]], a: 0.03, hold: dur * 0.5, d: dur * 0.4, amp: (o.amp ?? 1) * breath, dest: bankIn });
  if (s.onset === 'sh') k.burst(t, { type: 'white', filt: [['bandpass', 3200 * tract, 1.1], ['highpass', 1800, 0.7]], a: 0.02, hold: onset - 0.03, d: 0.04, amp: (o.amp ?? 1) * 0.6, dest: o.dest || k.out });
  return end;
}

// o: { syl, n, f0, dur, spread (s), amp, dest, drive }
export function troop(k, t, o) {
  let end = t;
  for (let i = 0; i < o.n; i++) {
    const p = k.pan(k.r(-0.7, 0.7), o.dest || k.out);
    end = Math.max(end, shout(k, t + Math.pow(k.rnd(), 1.5) * (o.spread ?? 0.07), {
      syl: o.syl, dur: o.dur * k.r(0.85, 1.15), f0: o.f0 * k.r(0.86, 1.14), tract: k.r(0.92, 1.08),
      amp: (o.amp ?? 1) * k.r(0.6, 1), drive: o.drive, dest: p,
    }));
  }
  return end;
}

const general = (syl, f0, dur, extra = {}) => (k) => {
  const p = k.pan(0, k.out);
  shout(k, 0.01, { syl, f0: f0 * k.r(0.95, 1.05), dur: dur * k.r(0.9, 1.1), amp: 1, drive: 2.2, breath: 0.3, dest: p, ...extra });
};
const crowd = (syl, n, f0, dur, extra = {}) => (k) => troop(k, 0.01, { syl, n, f0, dur, ...extra });

const base = { ch: 2, variants: 3, maxVoices: 2, send: 0.18, minInterval: 0.08 };
export const CRIES = {
  cry_move: { ...base, dur: 0.7, level: -12, build: crowd('ha', 7, 195, 0.3) },
  cry_attack: { ...base, dur: 1.0, level: -9, build: crowd('sha', 9, 230, 0.48, { drive: 2.2 }) },
  cry_stance: { ...base, dur: 0.5, level: -15, build: crowd('he', 6, 175, 0.18) },
  cry_turn: { ...base, dur: 0.45, level: -24, minInterval: 0.25, build: crowd('hm', 4, 125, 0.16, { drive: 0.6 }) },
  cry_work: { ...base, dur: 0.8, level: -13, build: crowd('hei', 6, 180, 0.34) },
  cry_motivate: {
    ...base, dur: 2.0, level: -9, maxVoices: 1,
    build(k) {
      const p = k.pan(0, k.out);
      shout(k, 0.01, { syl: 'wo', f0: 165 * k.r(0.95, 1.05), dur: 0.75, amp: 1, drive: 2, dest: p });
      troop(k, 0.95, { syl: 'ha', n: 8, f0: 200, dur: 0.26, amp: 0.8 });
      troop(k, 1.32, { syl: 'ha', n: 8, f0: 215, dur: 0.3, amp: 0.9 });
    },
  },
  cry_ability: { ...base, dur: 1.4, level: -8, maxVoices: 1, build: general('sha', 240, 0.85, { drive: 3 }) },
  cry_army: {
    ...base, dur: 2.4, level: -9, maxVoices: 1, minInterval: 0.5,
    build(k) {
      troop(k, 0.01, { syl: 'wo', n: 22, f0: 175, dur: 0.9, spread: 0.25, amp: 0.7 });
      troop(k, 1.05, { syl: 'ha', n: 22, f0: 205, dur: 0.35, spread: 0.08, amp: 0.9, drive: 1.8 });
    },
  },
  cry_move_gen: { ...base, dur: 0.6, level: -11, build: general('ha', 170, 0.3) },
  cry_attack_gen: { ...base, dur: 0.9, level: -8, build: general('sha', 215, 0.5, { drive: 2.8 }) },
  cry_stance_gen: { ...base, dur: 0.45, level: -14, build: general('he', 160, 0.18) },
  cry_turn_gen: { ...base, dur: 0.4, level: -23, minInterval: 0.25, build: general('hm', 115, 0.16, { drive: 0.6 }) },
  cry_work_gen: { ...base, dur: 0.7, level: -12, build: general('hei', 165, 0.34) },
};
