import { TAU } from './constants.ts';

// RIAA time constants (seconds)
export const T1 = 3180e-6;
export const T2 = 318e-6;
export const T3 = 75e-6;

export function riaaRecGain(f: number): number {
  const w = TAU * f;
  return (Math.hypot(1, w * T1) * Math.hypot(1, w * T3)) / Math.hypot(1, w * T2);
}

export const G1K = riaaRecGain(1000);

function besselI0(x: number): number {
  let s = 1;
  let t = 1;
  for (let k = 1; k < 40; k++) {
    t *= (x / (2 * k)) ** 2;
    s += t;
    if (t < 1e-12 * s) break;
  }
  return s;
}

function ksinc(t: number, half: number, cutoff: number, beta: number): number {
  const a = t / half;
  if (Math.abs(a) >= 1) return 0;
  const x = Math.PI * cutoff * t;
  const s = Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x;
  return (cutoff * s * besselI0(beta * Math.sqrt(1 - a * a))) / besselI0(beta);
}

export function makePolyphase(taps: number, phases: number, cutoff = 1, beta = 8): Float32Array {
  const c = new Float32Array((phases + 1) * taps);
  const half = taps / 2;
  for (let p = 0; p <= phases; p++) {
    const f = p / phases;
    let sum = 0;
    const row = new Float64Array(taps);
    for (let t = 0; t < taps; t++) {
      row[t] = ksinc(t - half + 1 - f, half, cutoff, beta);
      sum += row[t];
    }
    for (let t = 0; t < taps; t++) {
      c[p * taps + t] = row[t] / sum;
    }
  }
  return c;
}

export function makeLowpass(taps: number, cutoff: number, beta = 9): Float32Array {
  const h = new Float32Array(taps);
  const mid = (taps - 1) / 2;
  let sum = 0;
  for (let t = 0; t < taps; t++) {
    h[t] = ksinc(t - mid, mid + 1, cutoff, beta);
    sum += h[t];
  }
  for (let t = 0; t < taps; t++) h[t] /= sum;
  return h;
}

export type BiquadCoeffs = [number, number, number, number, number];

export function bilinear(b: [number, number, number], a: [number, number, number], fs: number): BiquadCoeffs {
  const K = 2 * fs;
  const K2 = K * K;
  const A0 = a[0] + a[1] * K + a[2] * K2;
  return [
    (b[0] + b[1] * K + b[2] * K2) / A0,
    (2 * b[0] - 2 * b[2] * K2) / A0,
    (b[0] - b[1] * K + b[2] * K2) / A0,
    (2 * a[0] - 2 * a[2] * K2) / A0,
    (a[0] - a[1] * K + a[2] * K2) / A0,
  ];
}

export function riaaPlayback(fs: number): BiquadCoeffs {
  return bilinear([G1K, G1K * T2, 0], [1, T1 + T3, T1 * T3], fs);
}

// Peaking EQ biquad for preamp character coloration
export function peakingEq(fc: number, q: number, gainDb: number, fs: number): BiquadCoeffs {
  const A = 10 ** (gainDb / 40);
  const w0 = (TAU * fc) / fs;
  const alpha = Math.sin(w0) / (2 * q);
  const cosW0 = Math.cos(w0);
  const a0 = 1 + alpha / A;
  return [
    (1 + alpha * A) / a0,
    (-2 * cosW0) / a0,
    (1 - alpha * A) / a0,
    (-2 * cosW0) / a0,
    (1 - alpha / A) / a0,
  ];
}

export function onePole(f: number, fs: number): number {
  return 1 - Math.exp((-TAU * f) / fs);
}

// Fast 32-bit integer hash returning [0, 1) without allocations
export function hash32(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export function hash32Signed(n: number): number {
  return hash32(n) * 2 - 1;
}

export function createRng(seed: number): (() => number) & { gauss: () => number } {
  let a = seed >>> 0;
  const u = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as (() => number) & { gauss: () => number };
  u.gauss = () => {
    const r = Math.sqrt(-2 * Math.log(1 - Math.min(0.999999, u())));
    return r * Math.cos(TAU * u());
  };
  return u;
}
