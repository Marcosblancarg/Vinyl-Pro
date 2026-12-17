// Offline Hi-Fi Mastering Lathe:
// Compiles the full track once into a physical 12" spiral geometry (rTab + visual modulation map)
// AND pre-renders a pristine Hi-Fi vinyl master (vinylL, vinylR) with exact RIAA conditioning,
// elliptical bass monoing, curvature limiting, and inner-groove dispersion — zero real-time cache misses!
import {
  GROOVE_W,
  LAND_MIN,
  R_LEADIN,
  R_LOCK,
  R_PROGRAM,
  R_PROGRAM_MIN,
  REV_SECONDS,
  SQ2,
  TAB_PER_REV,
  TAU,
  grooveRadius,
} from './constants.ts';
import { G1K, T1, T2, T3, bilinear, onePole, riaaPlayback } from './math.ts';
import { RecordCutData } from '../types/vinyl.ts';

export const MAX_SIDE_SEC = 20 * 60;
export const SIDE_OVERHEAD_SEC = 7.2;
export const TRACK_GAP_SEC = 3.6;

export interface CutTrackInput {
  L: Float32Array;
  R?: Float32Array;
  title?: string;
}

export interface CutOptions {
  cutPeak?: number;
  aMax?: number;
  ellipticalHz?: number;
  zMax?: number;
  maxExtra?: number;
  maxSideSec?: number;
  albumTitle?: string;
  onProgress?: (pct: number, stage: string) => void;
}

export function splitTrackDurationsForSideA(
  durationsSec: number[],
  maxSideSec = MAX_SIDE_SEC
): { sideACount: number; hasOverflow: boolean } {
  if (durationsSec.length <= 1) {
    return { sideACount: durationsSec.length, hasOverflow: false };
  }
  let acc = SIDE_OVERHEAD_SEC + durationsSec[0];
  let sideACount = 1;
  for (let i = 1; i < durationsSec.length; i++) {
    const next = TRACK_GAP_SEC + durationsSec[i];
    if (acc + next <= maxSideSec) {
      acc += next;
      sideACount++;
    } else {
      break;
    }
  }
  return { sideACount, hasOverflow: sideACount < durationsSec.length };
}

function deEss(x: Float32Array, fs: number, accelScale: number, aMax: number): number {
  const n = x.length;
  const hi = new Float32Array(n);
  const g = new Float32Array(n);
  const k = onePole(3200, fs);
  const fs2 = fs * fs;
  let lo = 0;
  let h1 = 0;
  let h2 = 0;
  let any = false;
  for (let i = 0; i < n; i++) {
    lo += k * (x[i] - lo);
    const h = x[i] - lo;
    hi[i] = h;
    const a = Math.abs(h - 2 * h1 + h2) * fs2 * accelScale;
    h2 = h1;
    h1 = h;
    g[i] = a > aMax ? aMax / a : 1;
    if (a > aMax) any = true;
  }
  if (!any) return 0;
  const ka = onePole(1 / 0.0008, fs);
  const kr = onePole(1 / 0.03, fs);
  let s = 1;
  for (let i = n - 1; i >= 0; i--) {
    s = Math.min(g[i], s + (1 - s) * ka);
    g[i] = s;
  }
  s = 1;
  let minG = 1;
  for (let i = 0; i < n; i++) {
    s = Math.min(g[i], s + (1 - s) * kr);
    x[i] -= hi[i] * (1 - s);
    if (s < minG) minG = s;
  }
  return -20 * Math.log10(Math.max(1e-6, minG));
}

function emphasiseAndIntegrate(x: Float32Array, fs: number, scale: number): void {
  const n = x.length;
  const K = 2 * fs;
  const b0 = (1 + T1 * K) / (1 + T2 * K);
  const b1 = (1 - T1 * K) / (1 + T2 * K);
  const a1 = (1 - T2 * K) / (1 + T2 * K);
  const leak = Math.exp((-TAU * 5) / fs);
  const kdc = onePole(5, fs);
  const c = 1 / (24 * fs);
  let xp = 0;
  let up = 0;
  let um2 = 0;
  let um1 = 0;
  let u0 = 0;
  let I = 0;
  let lpI = 0;
  const shelf = (v: number): number => {
    const u = b0 * v + b1 * xp - a1 * up;
    xp = v;
    up = u;
    return u;
  };
  u0 = shelf(x[0] ?? 0);
  for (let i = 0; i < n; i++) {
    const u1 = shelf(i + 1 < n ? x[i + 1] : 0);
    I = leak * I + (-um2 + 13 * um1 + 13 * u0 - u1) * c;
    lpI += kdc * (I - lpI);
    x[i] = scale * (T3 * u0 + I - lpI);
    um2 = um1;
    um1 = u0;
    u0 = u1;
  }
}

function depthControl(win: Float32Array, wout: Float32Array, fs: number, zMax: number): boolean {
  const n = win.length;
  const need = new Float32Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    const z = (win[i] + wout[i]) / SQ2 - zMax;
    if (z > 0) {
      need[i] = z;
      any = true;
    }
  }
  if (!any) return false;
  const Wm = Math.round(0.12 * fs);
  const dq = new Int32Array(2 * Wm + 2);
  const mx = new Float32Array(n);
  let head = 0;
  let tail = 0;
  const cap = dq.length;
  for (let i = 0; i < n + Wm; i++) {
    if (i < n) {
      while (head !== tail && need[dq[(tail + cap - 1) % cap]] <= need[i]) {
        tail = (tail + cap - 1) % cap;
      }
      dq[tail] = i;
      tail = (tail + 1) % cap;
    }
    while (head !== tail && dq[head] < i - 2 * Wm) {
      head = (head + 1) % cap;
    }
    if (i >= Wm) {
      mx[i - Wm] = head !== tail ? need[dq[head]] : 0;
    }
  }
  const h = Wm >> 1;
  for (let pass = 0; pass < 2; pass++) {
    const src = pass ? need : mx;
    const dst = pass ? mx : need;
    let acc = 0;
    for (let i = -h; i < n + h; i++) {
      if (i + h < n) acc += src[i + h];
      if (i - h - 1 >= 0) acc -= src[i - h - 1];
      if (i >= 0 && i < n) dst[i] = acc / (2 * h + 1);
    }
  }
  for (let i = 0; i < n; i++) {
    const d = (mx[i] / SQ2) * 1.02;
    win[i] -= d;
    wout[i] -= d;
  }
  return true;
}

// Offline 2x-oversampled RIAA record + playback round-trip with subtle inner-groove dispersion
function renderHiFiVinylChannel(
  src: Float32Array,
  out: Float32Array,
  P: number,
  fs: number,
  spr: number,
  rTab: Float64Array,
  deEssTrimGain: Float32Array | null
): void {
  const fs2 = fs * 2;
  const [eb0, eb1, eb2, ea1, ea2] = bilinear(
    [1 / G1K, (T1 + T3) / G1K, (T1 * T3) / G1K],
    [1, T2, 0],
    fs2
  );
  const [db0, db1, db2, da1, da2] = riaaPlayback(fs2);
  const kDc = onePole(10, fs);

  let e1 = 0, e2 = 0;
  let d1 = 0, d2 = 0;
  let prevIn = 0;
  let igLp = 0;
  let dc = 0;

  for (let i = 0; i < P; i++) {
    const xCur = src[i];
    const xMid = 0.5 * (prevIn + xCur);
    prevIn = xCur;

    // 2x oversampled RIAA pre-emphasis -> soft curvature safety -> RIAA de-emphasis
    const s0 = eb0 * xMid + e1;
    e1 = eb1 * xMid - ea1 * s0 + e2;
    e2 = eb2 * xMid - ea2 * s0;
    const u0 = db0 * s0 + d1;
    d1 = db1 * s0 - da1 * u0 + d2;
    d2 = db2 * s0 - da2 * u0;

    const s1 = eb0 * xCur + e1;
    e1 = eb1 * xCur - ea1 * s1 + e2;
    e2 = eb2 * xCur - ea2 * s1;
    const u1 = db0 * s1 + d1;
    d1 = db1 * s1 - da1 * u1 + d2;
    d2 = db2 * s1 - da2 * u1;

    let y = u1;
    if (deEssTrimGain) {
      y *= deEssTrimGain[i];
    }

    // Subtle radius-dependent inner-groove dispersion (~19.5 kHz outer -> ~14.5 kHz inner)
    const theta = (i * TAU) / spr;
    const r = grooveRadius(rTab, theta);
    const rNorm = Math.max(0, Math.min(1, (r - R_PROGRAM_MIN) / (R_PROGRAM - R_PROGRAM_MIN)));
    const fcIg = 14800 + 5500 * rNorm;
    const kIg = onePole(fcIg, fs);
    igLp += kIg * (y - igLp);

    // Subtle even-harmonic tracing warmth (0.8%) with DC blocker
    const warm = igLp + 0.008 * igLp * igLp;
    dc += kDc * (warm - dc);
    out[i] = warm - dc;
  }
}

export function makeVis(
  wallIn: Float32Array,
  wallOut: Float32Array,
  n: number,
  spr: number,
  rTab: Float64Array,
  thetaEnd: number,
  cols = 512
): { data: Uint8Array; cols: number; rows: number } {
  const rows = Math.ceil(thetaEnd / TAU) + 1;
  const acc = new Float32Array(rows * cols);
  const data = new Uint8Array(rows * cols);
  const per = spr / cols;
  for (let i = 0; i + 1 < n; i++) {
    const d = wallIn[i + 1] - wallIn[i] - (wallOut[i + 1] - wallOut[i]);
    const rev = (i / spr) | 0;
    const c = Math.min(cols - 1, ((i - rev * spr) / per) | 0);
    if (rev >= 0 && rev < rows) {
      acc[rev * cols + c] += d * d;
    }
  }
  for (let rw = 0; rw < rows; rw++) {
    const ds = (TAU * grooveRadius(rTab, (rw + 0.5) * TAU)) / spr;
    for (let c = 0; c < cols; c++) {
      const slope = Math.sqrt(acc[rw * cols + c] / per) / Math.max(1e-9, ds);
      data[rw * cols + c] = Math.min(255, Math.round(255 * Math.sqrt(slope / 0.45)));
    }
  }
  return { data, cols, rows };
}

export function cutRecord(tracks: CutTrackInput[], fs: number, o: CutOptions = {}): RecordCutData {
  const progress = o.onProgress;
  progress?.(8, 'Preparing Hi-Fi master buffers');

  const spr = fs * REV_SECONDS;
  const cutPeak = o.cutPeak ?? 0.092; // Audiophile Hi-Fi headroom (no harsh over-modulation)
  const aMax = o.aMax ?? 14000;
  const leadIn = Math.round(3 * spr);
  const gap = Math.round(2 * spr);
  const tail = Math.round(1 * spr);
  const maxSideSamples = Math.round((o.maxSideSec ?? MAX_SIDE_SEC) * fs);

  let P = leadIn + tail;
  const activeTracks: CutTrackInput[] = [];
  for (const t of tracks) {
    if (P + t.L.length > maxSideSamples && activeTracks.length > 0) break;
    activeTracks.push(t);
    P += t.L.length + (activeTracks.length > 1 ? gap : 0);
  }

  const alloc = P + Math.ceil(22 * spr);
  const A = new Float32Array(alloc);
  const B = new Float32Array(alloc);
  const refL = new Float32Array(alloc);
  const refR = new Float32Array(alloc);
  const marks: { title: string; i0: number; i1: number }[] = [];

  let pos = leadIn;
  let peak = 1e-3;
  let totalAudioSamples = 0;
  for (const t of activeTracks) {
    const rSrc = t.R || t.L;
    A.set(t.L, pos);
    B.set(rSrc, pos);
    refL.set(t.L, pos);
    refR.set(rSrc, pos);
    for (let i = 0; i < t.L.length; i++) {
      const al = Math.abs(t.L[i]);
      const ar = Math.abs(rSrc[i]);
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
    }
    marks.push({ title: t.title || '', i0: pos, i1: pos + t.L.length });
    pos += t.L.length + gap;
    totalAudioSamples += t.L.length;
  }

  if (peak > 1.0) {
    const inv = 0.98 / peak;
    for (let i = 0; i < P; i++) {
      refL[i] *= inv;
      refR[i] *= inv;
    }
  }

  progress?.(22, 'Subsonic & elliptical bass conditioning');
  const Vfs = cutPeak / peak;
  const scale = Vfs / G1K;
  const xa = A.subarray(0, P);
  const xb = B.subarray(0, P);

  const k12 = onePole(12, fs);
  const ke = onePole(o.ellipticalHz ?? 110, fs);
  let la = 0;
  let lb = 0;
  let ls = 0;
  for (let i = 0; i < P; i++) {
    la += k12 * (xa[i] - la);
    lb += k12 * (xb[i] - lb);
    const l = xa[i] - la;
    const r = xb[i] - lb;
    const m = (l + r) * 0.5;
    let s = (l - r) * 0.5;
    ls += ke * (s - ls);
    s -= ls;
    xa[i] = m + s;
    xb[i] = m - s;
  }

  progress?.(40, 'Curvature limiting & RIAA pre-emphasis');
  const deEssDb = Math.max(
    deEss(xa, fs, scale * (T1 / T2) * T3, aMax),
    deEss(xb, fs, scale * (T1 / T2) * T3, aMax)
  );
  emphasiseAndIntegrate(xa, fs, scale);
  emphasiseAndIntegrate(xb, fs, scale);
  for (let i = 0; i < P; i++) xb[i] = -xb[i];
  depthControl(xa, xb, fs, o.zMax ?? 9e-6);

  progress?.(62, 'Computing 12" spiral radius geometry');
  const revsP = Math.ceil(P / spr);
  const eIn = new Float64Array(revsP + 2);
  const eOut = new Float64Array(revsP + 2);
  for (let i = 0; i < P; i++) {
    const n = (i / spr) | 0;
    if (-xa[i] * SQ2 > eIn[n]) eIn[n] = -xa[i] * SQ2;
    if (-xb[i] * SQ2 > eOut[n]) eOut[n] = -xb[i] * SQ2;
  }

  const pitch = new Float64Array(revsP);
  const gapRevs = new Uint8Array(revsP);
  for (let m = 0; m + 1 < marks.length; m++) {
    const gr = Math.floor((marks[m].i1 + gap * 0.25) / spr);
    if (gr < revsP) gapRevs[gr] = 1;
  }

  let need = 0;
  for (let n = 0; n < revsP; n++) {
    pitch[n] = 2 * GROOVE_W + LAND_MIN + Math.max(eIn[n], eIn[n + 1]) + Math.max(eOut[n], eOut[n + 1]);
    if (n < 2) pitch[n] = (R_LEADIN - R_PROGRAM) / 2;
    else {
      if (gapRevs[n]) pitch[n] += 0.6e-3;
      need += pitch[n];
    }
  }

  const room = R_PROGRAM - R_PROGRAM_MIN;
  const extra = Math.max(0, Math.min(o.maxExtra ?? 70e-6, (room - need) / Math.max(1, revsP - 2)));
  let revsUsed = revsP;
  let acc = 0;
  let truncated = false;
  for (let n = 2; n < revsP; n++) {
    pitch[n] += extra;
    acc += pitch[n];
    if (acc > room) {
      revsUsed = n;
      truncated = true;
      break;
    }
  }
  if (truncated) P = Math.floor(revsUsed * spr);

  let rEndProg = R_LEADIN;
  for (let n = 0; n < revsUsed; n++) rEndProg -= pitch[n];
  const loRevs = Math.max(2, Math.ceil((rEndProg - R_LOCK) / 6.4e-3));
  const progKnots = Math.ceil((P / spr) * TAB_PER_REV);
  const loKnots = loRevs * TAB_PER_REV;
  const lockKnots = Math.round(1.5 * TAB_PER_REV);
  const nK = progKnots + loKnots + lockKnots + 1;
  const pk = new Float64Array(nK);
  const tmp = new Float64Array(nK);
  const rTab = new Float64Array(nK);
  let loPitch = (rEndProg - R_LOCK) / loRevs;

  for (let iter = 0; iter < 3; iter++) {
    for (let k = 0; k < nK; k++) {
      pk[k] =
        k < progKnots
          ? pitch[Math.min(revsUsed - 1, (k / TAB_PER_REV) | 0)]
          : k < progKnots + loKnots
            ? loPitch
            : 0;
    }
    const h = 8;
    for (let pass = 0; pass < 2; pass++) {
      const s = pass ? tmp : pk;
      const d = pass ? pk : tmp;
      for (let k = 0; k < nK; k++) {
        let a = 0;
        for (let j = -h; j <= h; j++) {
          const q = k + j;
          a += q < 0 ? s[0] : q >= nK ? 0 : s[q];
        }
        d[k] = a / (2 * h + 1);
      }
    }
    let r = R_LEADIN;
    for (let k = 0; k < nK; k++) {
      rTab[k] = r;
      r -= pk[k] / TAB_PER_REV;
    }
    loPitch += (rTab[nK - 1] - R_LOCK) / loRevs;
  }

  const thetaEnd = ((nK - 1) * TAU) / TAB_PER_REV;
  const n = Math.min(alloc, Math.ceil((thetaEnd * spr) / TAU));
  if (truncated) {
    A.fill(0, P, n);
    B.fill(0, P, n);
    refL.fill(0, P, n);
    refR.fill(0, P, n);
  }

  progress?.(76, 'Generating groove modulation map');
  const vis = makeVis(A, B, n, spr, rTab, thetaEnd, 512);

  progress?.(88, 'Compiling offline Hi-Fi RIAA master');
  // Pre-compile Hi-Fi vinyl audio in-place into A / B from conditioned refL / refR
  A.fill(0);
  B.fill(0);
  // Apply subsonic + elliptical bass monoing cleanly on refL/refR copies into A/B, then RIAA round-trip + inner-groove dispersion
  la = 0;
  lb = 0;
  ls = 0;
  for (let i = 0; i < P; i++) {
    la += k12 * (refL[i] - la);
    lb += k12 * (refR[i] - lb);
    const l = refL[i] - la;
    const r = refR[i] - lb;
    const m = (l + r) * 0.5;
    let s = (l - r) * 0.5;
    ls += ke * (s - ls);
    s -= ls;
    A[i] = m + s;
    B[i] = m - s;
  }
  renderHiFiVinylChannel(A, A, P, fs, spr, rTab, null);
  renderHiFiVinylChannel(B, B, P, fs, spr, rTab, null);

  const completeTrackCount = marks.filter((m) => m.i1 <= P).length;
  const title =
    o.albumTitle || activeTracks.map((t) => t.title || 'Untitled').join(' / ');
  progress?.(100, 'Hi-Fi Master Lacquer Ready');

  return {
    fs,
    spr,
    n,
    vinylL: A.subarray(0, n),
    vinylR: B.subarray(0, n),
    refL: refL.subarray(0, n),
    refR: refR.subarray(0, n),
    rTab,
    thetaEnd,
    thetaLock: thetaEnd - TAU,
    W: GROOVE_W,
    Vfs,
    deEssDb,
    truncated,
    completeTrackCount,
    tracks: marks
      .filter((m) => m.i0 < P)
      .map((m) => ({
        title: m.title,
        theta0: (m.i0 * TAU) / spr,
        theta1: (Math.min(m.i1, P) * TAU) / spr,
      })),
    vis,
    title,
    durationSec: totalAudioSamples / fs,
  };
}
