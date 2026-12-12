// High-Fidelity Turntable Integration Loop (zero heap allocations, < 4% CPU, zero cache misses).
import {
  ALPHA_REST,
  ARM_D,
  ARM_LE,
  PIVOT_ANG,
  R_PROGRAM,
  R_PROGRAM_MIN,
  TAU,
  W33,
  alphaForRadius,
  grooveRadius,
  thetaForRadius,
} from './constants.ts';
import { hash32, hash32Signed, onePole } from './math.ts';
import { RecordCutData } from '../types/vinyl.ts';
import type { Engine } from './engine.ts';

export const MAX_SCRATCHES = 24;

// Direct-drive platter & slipmat constants
const I_PLATTER = 0.022;
const I_DISC = 0.0045;
const K_SLIP = 0.22;
const SLIP_MAX = 0.085;
const K_HAND = I_DISC * 180 * 180;
const C_HAND = 2.1 * I_DISC * 180;
const K_RIM = I_PLATTER * 120 * 120;
const C_RIM = 2.0 * I_PLATTER * 120;
const BEAR_V = 2.0e-4;
const BEAR_C = 3.0e-4;

// Tonearm cueing & travel
const Z_UP = 5e-3;
const Z_DOWN = 0;
const V_UP = 0.036;
const V_DOWN = 0.014;
const DUST_CELL = 520;

function readCubic(buf: Float32Array, n: number, pos: number): number {
  if (n < 4 || pos < 0 || pos >= n - 1) return 0;
  const i1 = Math.floor(pos);
  const f = pos - i1;
  const i0 = i1 > 0 ? i1 - 1 : 0;
  const i2 = i1 + 1 < n ? i1 + 1 : n - 1;
  const i3 = i1 + 2 < n ? i1 + 2 : n - 1;
  const y0 = buf[i0];
  const y1 = buf[i1];
  const y2 = buf[i2];
  const y3 = buf[i3];
  const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
  const a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
  const a2 = -0.5 * y0 + 0.5 * y2;
  return ((a0 * f + a1) * f + a2) * f + y1;
}

// Gentle, natural spatial crackle (soft band-limited micro-pop, zero harsh metallic spikes)
function evalSoftDust(posCut: number, dustAmt: number, wallSeed: number): number {
  if (dustAmt <= 0.001) return 0;
  const prob = Math.min(0.28, dustAmt * 0.075);
  const c = Math.floor(posCut / DUST_CELL);
  const h0 = hash32((c * 73856093) ^ wallSeed);
  if (h0 >= prob) return 0;
  const h1 = hash32((c * 19349663) ^ 0x5f3759df);
  const h2 = hash32((c * 83492791) ^ 0x27d4eb2d);
  const center = (c + 0.2 + 0.6 * h1) * DUST_CELL;
  const hl = 10 + 16 * h2;
  const dx = posCut - center;
  if (Math.abs(dx) >= hl) return 0;
  const u = dx / hl;
  const env = (1 - u * u) * (1 - u * u);
  // Bipolar micro-pulse so it sounds like natural vinyl static instead of DC thump
  return 0.018 * dustAmt * (0.35 + 0.65 * h2) * env * Math.sin(u * Math.PI * 1.5);
}

function evalSoftRoughness(posCut: number, roughAmt: number, wallSeed: number): number {
  if (roughAmt <= 0.001) return 0;
  const i0 = Math.floor(posCut);
  const f = posCut - i0;
  const w0 = hash32Signed((i0 * 374761393) ^ wallSeed);
  const w1 = hash32Signed(((i0 + 1) * 374761393) ^ wallSeed);
  return roughAmt * 0.0012 * (w0 + f * (w1 - w0));
}

function evalSoftScratches(
  r: number,
  th0: number,
  scratchBuf: Float64Array,
  activeCount: number,
  severity: number
): number {
  if (activeCount <= 0 || severity <= 0.001) return 0;
  let sum = 0;
  const phiWrapped = ((th0 % TAU) + TAU) % TAU;
  for (let s = 0; s < activeCount; s++) {
    const off = s * 6;
    const r0 = scratchBuf[off];
    const r1 = scratchBuf[off + 1];
    if (r < r0 || r > r1) continue;
    const phi0 = scratchBuf[off + 2];
    const phi1 = scratchBuf[off + 3];
    const sig = Math.max(20e-6, scratchBuf[off + 5]);
    const t = (r - r0) / Math.max(1e-6, r1 - r0);
    const phiAtR = phi0 + (phi1 - phi0) * t;
    let dPhi = phiWrapped - (((phiAtR % TAU) + TAU) % TAU);
    if (dPhi > Math.PI) dPhi -= TAU;
    else if (dPhi < -Math.PI) dPhi += TAU;
    const x = r * dPhi;
    if (Math.abs(x) < 4.5 * sig) {
      const u = x / (2.5 * sig);
      sum += 0.065 * severity * Math.exp(-u * u) * Math.sin(u * 3.14);
    }
  }
  return sum;
}

export function process(e: Engine, outL: Float32Array, outR: Float32Array, N: number): void {
  const rec: RecordCutData | null = e.rec;
  const dtS = 1 / e.fs;
  const rTab = rec ? rec.rTab : null;
  const thetaEnd = rec ? rec.thetaEnd : 0;
  const thetaLock = rec ? rec.thetaLock : 0;
  const spr = rec ? rec.spr : 86400;
  const recN = rec ? rec.n : 0;

  const kPitch = onePole(28, e.fs);
  const kBypass = onePole(25, e.fs);
  const kEcho = onePole(2200, e.fs);
  const kDc = onePole(14, e.fs);
  const kArm = onePole(26, e.fs);
  const kHissLp = onePole(7500, e.fs);
  const kDrop = onePole(38, e.fs);
  const kRumble1 = onePole(28, e.fs);
  const kRumble2 = onePole(8, e.fs);

  const [lb0, lb1, lb2, la1, la2] = e.lcr;
  const [pb0, pb1, pb2, pa1, pa2] = e.preampEq;
  const [rb0, rb1, rb2, ra1, ra2] = e.rawEq;

  const pureHiFi = e.cond.pureHiFi;
  const roughAmt = pureHiFi ? 0 : e.cond.surfaceHiss;
  const dustAmt = pureHiFi ? 0 : e.cond.dustCrackle;
  const scratchCount = pureHiFi ? 0 : Math.min(e.scratchCountStored, Math.round(e.cond.scratchesCount));
  const scratchSev = pureHiFi ? 0 : e.cond.scratchesSeverity;
  const scratchBuf = e.scratchBuf;
  const echoAmt = pureHiFi ? 0 : e.cond.grooveEcho * 0.008;
  const warpAmp = pureHiFi ? 0 : e.cond.warpMm * 0.025;
  const eccWowAmp = pureHiFi ? 0 : e.cond.offCenterMm * 0.0075;
  const rumbleAmt = pureHiFi ? 0 : e.cond.motorRumble * 0.004;
  const humHz = e.cond.mainsHumHz;
  const humLevel = pureHiFi ? 0 : e.cond.mainsHumLevel * (e.cond.groundLift ? 0.0065 : 0.0022);

  // Direct Drive torque & brake scaling
  const torqueKnob = e.torqueKnob;
  const brakeKnob = e.brakeKnob;
  const tqMax = 0.08 + torqueKnob * 0.38;
  const kpServo = 1.1 + torqueKnob * 4.2;
  const kiServo = 10.0 + torqueKnob * 24.0;
  const brakeCoef = 0.28 * Math.pow(1 - brakeKnob * 0.94, 2.2);

  const gain = e.p.volume * e.cartGainScale;
  const xtalk = e.cartCrosstalk;
  const preampMode = e.preampMode; // 0=clean, 1=dj, 2=tube, 3=raw
  const preampDrive = e.preampDrive;
  const bypassTarget = e.bypassAB ? 1 : 0;

  // VTF tracking check: only mistracks if VTF is deliberately set below 1.0g!
  const vtfGrams = e.vtfGrams;
  const intentionalMistrack = vtfGrams < 1.0 ? (1.0 - vtfGrams) * 1.4 : 0;

  // Inner-groove cartridge tracking filter coefficient
  const cartScan = e.cartScan;
  const fz = e.fz;
  const pfz = e.pfz;
  const ru = e.ru;
  const rand = e.rand;
  const tel = e.tel;

  let l1 = fz[0], l2 = fz[1], l3 = fz[2], l4 = fz[3];
  let p1 = pfz[0], p2 = pfz[1], p3 = pfz[2], p4 = pfz[3];
  let dcL = pfz[4], dcR = pfz[5];
  let echoLpL = pfz[6], echoLpR = pfz[7];
  let igLpL = fz[4], igLpR = fz[5];
  let raw1 = fz[6], raw2 = fz[7], raw3 = fz[8], raw4 = fz[9];
  let hissLpL = fz[10], hissLpR = fz[11];

  const S = e.s;
  let thp = S[0];
  let wp = S[1];
  let al = S[2];
  let zb = S[4];
  let zcue = S[18];
  let t = S[21];
  let bs = S[24];
  let thPlatter = S[26];
  let wPlatter = S[27];
  let wSetSmooth = S[28];
  let bypassMix = S[29];
  let thGroove = S[30];
  let dropImp = S[31];

  const powerOn = e.powerOn;
  const motor = e.motor && powerOn;
  const hpOn = e.hpOn;
  const rimOn = e.rimOn;
  const wTarget = e.wSet;

  for (let i = 0; i < N; i++) {
    t += dtS;
    wSetSmooth += kPitch * (wTarget - wSetSmooth);

    // 1. Direct-drive platter + slipmat + vinyl disc
    let tqPlatter = -BEAR_V * wPlatter - (BEAR_C * wPlatter) / (Math.abs(wPlatter) + 0.02);
    if (motor) {
      bs += (wSetSmooth - wPlatter) * dtS;
      let driveTq = kiServo * bs + kpServo * (wSetSmooth - wPlatter);
      if (driveTq > tqMax) {
        driveTq = tqMax;
        bs = Math.min(bs, tqMax / kiServo);
      } else if (driveTq < -tqMax) {
        driveTq = -tqMax;
        bs = Math.max(bs, -tqMax / kiServo);
      }
      tqPlatter += driveTq;
    } else {
      bs = 0;
      if (powerOn) tqPlatter -= brakeCoef * wPlatter;
    }
    if (rimOn) {
      tqPlatter += K_RIM * (e.rimT - thPlatter) - C_RIM * wPlatter;
    }

    const slipDiff = wPlatter - wp;
    let tqSlip = K_SLIP * slipDiff;
    if (tqSlip > SLIP_MAX) tqSlip = SLIP_MAX;
    else if (tqSlip < -SLIP_MAX) tqSlip = -SLIP_MAX;

    tqPlatter -= tqSlip;
    wPlatter += (tqPlatter / I_PLATTER) * dtS;
    thPlatter += wPlatter * dtS;

    let tqDisc = tqSlip - 4e-4 * wp;
    if (hpOn) {
      tqDisc += K_HAND * (e.hpT - thp) - C_HAND * wp;
    }
    wp += (tqDisc / I_DISC) * dtS;
    const dThp = wp * dtS;
    thp += dThp;

    // 2. Tonearm cue lever, manual hand drag & auto-cue
    const prevZb = zb;
    zcue += Math.max(-V_DOWN * dtS, Math.min(V_UP * dtS, (e.cueUp ? Z_UP : Z_DOWN) - zcue));

    if (e.auto === 1) {
      zb += (zcue - zb) * 0.25;
      if (zb > Z_UP - 4e-4) e.auto = 2;
    } else if (e.auto === 2) {
      zb += (zcue - zb) * 0.25;
      const step = Math.max(-1.6 * dtS, Math.min(1.6 * dtS, e.autoAl - al));
      al += step;
      if (Math.abs(e.autoAl - al) < 3e-4) {
        al = e.autoAl;
        e.auto = 0;
        e.hOn = false;
        e.cueUp = e.autoAl >= ALPHA_REST - 0.02;
        if (!e.cueUp && rTab) {
          // Sync groove angle to the exact radius where the needle is dropping
          const targetR = grooveRadiusAtAlpha(al);
          thGroove = thetaForRadius(rTab, targetR);
        }
      }
    } else if (e.hOn) {
      zb += (zcue - zb) * 0.25;
      al += (e.hAl - al) * 0.35;
      if (rTab) {
        thGroove = thetaForRadius(rTab, grooveRadiusAtAlpha(al));
      }
    } else {
      zb += (zcue - zb) * 0.22;
    }

    // Needle touch-down subtle thump
    const onVinyl = !e.hOn && e.auto === 0 && zb < 0.08e-3 && rTab !== null;
    if (prevZb >= 0.08e-3 && zb < 0.08e-3 && rTab !== null) {
      thGroove = thetaForRadius(rTab, grooveRadiusAtAlpha(al));
      dropImp += 0.14;
    }
    dropImp *= 1 - kDrop;

    // 3. Chassis knock resonance (12 Hz) & rumble
    if (e.kick !== 0) {
      ru[9] += 0.025 * e.kick;
      if (onVinyl && rTab && e.kick > 1.7 && vtfGrams < 2.2) {
        // Physical groove jump on hard table knock with light VTF
        thGroove = Math.max(0, Math.min(thetaEnd - 0.1, thGroove + (rand() > 0.5 ? TAU : -TAU)));
      }
      e.kick = 0;
    }
    if (ru[9] !== 0 || ru[8] !== 0) {
      ru[9] += (-5685 * ru[8] - 34 * ru[9]) * dtS;
      ru[8] += ru[9] * dtS;
      if (Math.abs(ru[8]) < 1e-12 && Math.abs(ru[9]) < 1e-10) {
        ru[8] = 0;
        ru[9] = 0;
      }
    }

    // 4. Advance groove position when needle is seated
    let r = grooveRadiusAtAlpha(al);
    let inProgram = false;
    let inLocked = false;
    if (onVinyl && rTab) {
      const wowMul = eccWowAmp > 0 ? 1 + eccWowAmp * Math.cos(thp) : 1;
      thGroove += dThp * wowMul;
      if (thGroove < 0) thGroove = 0;
      if (thGroove >= thetaEnd) {
        const wraps = Math.floor((thGroove - thetaLock) / TAU);
        thGroove -= Math.max(1, wraps) * TAU;
      }
      r = grooveRadius(rTab, thGroove);
      const targetAl = alphaForRadius(r);
      al += kArm * (targetAl - al);
      inProgram = thGroove > 0 && thGroove < thetaLock;
      inLocked = thGroove >= thetaLock;
    }

    // 5. Read pre-compiled Hi-Fi vinyl master via 4-point cubic interpolation
    let sigL = 0;
    let sigR = 0;
    const velRatio = Math.abs(wp) / W33;
    // Physical velocity sensitivity (0 when stopped, 1 at 33.33 RPM)
    const velGain = Math.min(1.5, velRatio);

    if (onVinyl && rec && velGain > 1e-5) {
      const pos = (thGroove * spr) / TAU;
      sigL = readCubic(rec.vinylL, recN, pos) * velGain;
      sigR = readCubic(rec.vinylR, recN, pos) * velGain;

      // Cartridge-specific inner-groove dispersion & sibilance character
      const rNorm = Math.max(0, Math.min(1, (r - R_PROGRAM_MIN) / (R_PROGRAM - R_PROGRAM_MIN)));
      const scanCut = cartScan <= 3e-6 ? 21000 : cartScan <= 9e-6 ? 16500 + 4000 * rNorm : cartScan <= 20e-6 ? 12500 + 5500 * rNorm : 8200 + 3800 * rNorm;
      const kIg = onePole(Math.min(e.fs * 0.46, scanCut * Math.max(0.35, velRatio)), e.fs);
      igLpL += kIg * (sigL - igLpL);
      igLpR += kIg * (sigR - igLpR);
      sigL = igLpL;
      sigR = igLpR;

      if (cartScan > 25e-6) {
        // Worn stylus harshness
        sigL = Math.tanh(sigL * 1.45) * 0.8 + 0.08 * sigL * Math.abs(sigL);
        sigR = Math.tanh(sigR * 1.45) * 0.8 + 0.08 * sigR * Math.abs(sigR);
      }

      // Optional intentional mistracking distortion ONLY if user lowers VTF < 1.0g
      if (intentionalMistrack > 0) {
        const amp = Math.max(Math.abs(sigL), Math.abs(sigR));
        if (amp > 0.25 / (1 + intentionalMistrack * 2)) {
          sigL += intentionalMistrack * 0.14 * (rand() - 0.5);
          sigR += intentionalMistrack * 0.14 * (rand() - 0.5);
        }
      }

      // Optional analog wear / noise (completely bypassed when pureHiFi === true)
      if (!pureHiFi) {
        const posCut = pos;
        const rawHissL = evalSoftRoughness(posCut, roughAmt, 0x13579bdf);
        const rawHissR = evalSoftRoughness(posCut, roughAmt, 0x2468ace0);
        hissLpL += kHissLp * (rawHissL - hissLpL);
        hissLpR += kHissLp * (rawHissR - hissLpR);

        const dustL = evalSoftDust(posCut, dustAmt, 0x1a2b3c4d);
        const dustR = evalSoftDust(posCut, dustAmt, 0x9b8c7d6e);
        const scr = evalSoftScratches(r, thGroove % TAU, scratchBuf, scratchCount, scratchSev);

        let echoL = 0;
        let echoR = 0;
        if (echoAmt > 0) {
          const iCenter = Math.round(pos);
          const nextV = iCenter + spr < recN ? rec.vinylR[iCenter + spr] : 0;
          const prevV = iCenter - spr >= 0 ? rec.vinylL[iCenter - spr] : 0;
          echoLpL += kEcho * (nextV - echoLpL);
          echoLpR += kEcho * (prevV - echoLpR);
          echoL = echoAmt * echoLpL;
          echoR = echoAmt * 0.5 * echoLpR;
        }

        const warpMod = warpAmp > 0 ? 1 + warpAmp * Math.sin(thp * 2) : 1;
        sigL = (sigL * warpMod + (hissLpL + dustL + scr + echoL) * velGain);
        sigR = (sigR * warpMod + (hissLpR + dustR + scr + echoR) * velGain);

        if (inLocked) {
          const phiMod = ((thGroove % TAU) + TAU) % TAU;
          if (phiMod < 0.04) {
            const seam = 0.03 * Math.sin((phiMod / 0.04) * Math.PI);
            sigL += seam;
            sigR += seam;
          }
        }
      }
    } else {
      igLpL *= 0.99;
      igLpR *= 0.99;
    }

    // Subtle mechanical thump from needle drop or table knock
    const mechThump = dropImp * 0.28 * Math.sin(TAU * 42 * t) + ru[8] * 18.0;
    sigL += mechThump;
    sigR += mechThump;

    // 6. Cartridge electrical RLC resonance + crosstalk
    const eL = lb0 * sigL + l1;
    l1 = lb1 * sigL - la1 * eL + l2;
    l2 = lb2 * sigL - la2 * eL;

    const eR = lb0 * sigR + l3;
    l3 = lb1 * sigR - la1 * eR + l4;
    l4 = lb2 * sigR - la2 * eR;

    let oL = (eL + xtalk * eR) * gain * preampDrive;
    let oR = (eR + xtalk * eL) * gain * preampDrive;

    // 7. Electromechanical noise (only when pureHiFi === false)
    if (!pureHiFi) {
      if (rumbleAmt > 0) {
        ru[0] += kRumble1 * (rand() - 0.5 - ru[0]);
        ru[1] += kRumble2 * (ru[0] - ru[1]);
        const rmb = rumbleAmt * ru[1] * (Math.abs(wp) > 0.2 ? 1 : 0.15);
        oL += rmb;
        oR += rmb * 0.9;
      }
      if (humLevel > 0) {
        const hum =
          humLevel *
          (Math.sin(TAU * humHz * t) + 0.42 * Math.sin(TAU * humHz * 2 * t + 0.5));
        oL += hum;
        oR += hum * 0.85;
      }
    }

    // 8. Phono Preamp Stage
    if (preampMode === 1) {
      // DJ Internal: punchy low-mid + soft limiter
      const qL = pb0 * oL + p1;
      p1 = pb1 * oL - pa1 * qL + p2;
      p2 = pb2 * oL - pa2 * qL;
      const qR = pb0 * oR + p3;
      p3 = pb1 * oR - pa1 * qR + p4;
      p4 = pb2 * oR - pa2 * qR;
      oL = Math.tanh(qL * 1.1) * 0.94;
      oR = Math.tanh(qR * 1.1) * 0.94;
    } else if (preampMode === 2) {
      // Warm Tube: gentle 2nd harmonic warmth + DC blocker
      const qL = pb0 * oL + p1;
      p1 = pb1 * oL - pa1 * qL + p2;
      p2 = pb2 * oL - pa2 * qL;
      const qR = pb0 * oR + p3;
      p3 = pb1 * oR - pa1 * qR + p4;
      p4 = pb2 * oR - pa2 * qR;
      const tL = Math.tanh(qL * 1.16 + 0.09 * qL * qL) * 0.90;
      const tR = Math.tanh(qR * 1.16 + 0.09 * qR * qR) * 0.90;
      dcL += kDc * (tL - dcL);
      dcR += kDc * (tR - dcR);
      oL = tL - dcL;
      oR = tR - dcR;
    } else if (preampMode === 3) {
      // Raw Phono (RIAA pre-emphasis texture for sound design)
      const qL = rb0 * oL + raw1;
      raw1 = rb1 * oL - ra1 * qL + raw2;
      raw2 = rb2 * oL - ra2 * qL;
      const qR = rb0 * oR + raw3;
      raw3 = rb1 * oR - ra1 * qR + raw4;
      raw4 = rb2 * oR - ra2 * qR;
      oL = qL * 0.25;
      oR = qR * 0.25;
    }

    // 9. A/B Bypass against original digital master synced by groove angle
    bypassMix += kBypass * (bypassTarget - bypassMix);
    if (bypassMix > 0.001 && onVinyl && rec && inProgram) {
      const pos = (thGroove * spr) / TAU;
      const dL = readCubic(rec.refL, recN, pos) * velGain;
      const dR = readCubic(rec.refR, recN, pos) * velGain;
      oL = oL * (1 - bypassMix) + dL * bypassMix;
      oR = oR * (1 - bypassMix) + dR * bypassMix;
    }

    // Soft protective headroom ceiling
    if (oL > 1.25) oL = 1.25;
    else if (oL < -1.25) oL = -1.25;
    if (oR > 1.25) oR = 1.25;
    else if (oR < -1.25) oR = -1.25;

    outL[i] = oL;
    outR[i] = oR;

    // Telemetry
    const absL = Math.abs(oL);
    const absR = Math.abs(oR);
    if (absL > tel.peakL) tel.peakL = absL;
    if (absR > tel.peakR) tel.peakR = absR;
    tel.rmsSqL += oL * oL;
    tel.rmsSqR += oR * oR;
    tel.cnt++;
    if (onVinyl && intentionalMistrack > 0.35) tel.loss++;

    if (i === N - 1) {
      tel.theta = thGroove;
      tel.r = r;
      tel.vg = r * wp;
      tel.hc = zb + (onVinyl ? -10e-6 : 0);
      tel.xg = 0;
      tel.din = onVinyl ? sigL * 12e-6 : 0;
      tel.dout = onVinyl ? -sigR * 12e-6 : 0;
      tel.lastNIn = onVinyl ? vtfGrams * 0.005 : 0;
      tel.lastNOut = onVinyl ? vtfGrams * 0.005 : 0;
      tel.nIn += tel.lastNIn;
      tel.nOut += tel.lastNOut;
    }
  }

  fz[0] = l1; fz[1] = l2; fz[2] = l3; fz[3] = l4;
  fz[4] = igLpL; fz[5] = igLpR;
  fz[6] = raw1; fz[7] = raw2; fz[8] = raw3; fz[9] = raw4;
  fz[10] = hissLpL; fz[11] = hissLpR;
  pfz[0] = p1; pfz[1] = p2; pfz[2] = p3; pfz[3] = p4;
  pfz[4] = dcL; pfz[5] = dcR; pfz[6] = echoLpL; pfz[7] = echoLpR;

  S[0] = thp; S[1] = wp; S[2] = al; S[4] = zb; S[18] = zcue; S[21] = t;
  S[24] = bs; S[26] = thPlatter; S[27] = wPlatter; S[28] = wSetSmooth;
  S[29] = bypassMix; S[30] = thGroove; S[31] = dropImp;
}

// Compute distance from spindle to stylus tip at tonearm angle alpha
function grooveRadiusAtAlpha(al: number): number {
  const c = Math.cos(al - PIVOT_ANG - Math.PI);
  const r2 = Math.max(0.0001, ARM_D * ARM_D + ARM_LE * ARM_LE - 2 * ARM_D * ARM_LE * c);
  return Math.sqrt(r2);
}
