// Hi-Fi Turntable Engine state, cartridge/preamp/surface parameterization, and telemetry.
import {
  ALPHA_MIN,
  ALPHA_REST,
  G_ACCEL,
  RPM33,
  SQ2,
  TAU,
  W33,
  alphaForRadius,
  grooveRadius,
} from './constants.ts';
import { CARTRIDGES } from './cartridges.ts';
import { DEFAULT_SURFACE_CONDITION } from './presets.ts';
import {
  BiquadCoeffs,
  G1K,
  T1,
  T2,
  T3,
  bilinear,
  createRng,
  peakingEq,
} from './math.ts';
import { MAX_SCRATCHES, process } from './engine-core.ts';
import {
  CartridgeId,
  MicroscopeSnapshot,
  PreampId,
  RecordCutData,
  ScratchMark,
  SurfaceCondition,
  TelemetryData,
} from '../types/vinyl.ts';

export interface EngineParams {
  vtf: number;
  antiskate: number;
  Lc: number;
  Rc: number;
  Cl: number;
  Rl: number;
  volume: number;
  R: number;
}

export class Engine {
  public s = new Float64Array(32);
  public fs: number;
  public OS = 1;
  public fsF: number;
  public rec: RecordCutData | null = null;
  public rand = createRng(12345);

  public p: EngineParams;
  public lcr: BiquadCoeffs = [1, 0, 0, 0, 0];
  public preampEq: BiquadCoeffs = [1, 0, 0, 0, 0];
  public rawEq: BiquadCoeffs = [1, 0, 0, 0, 0];
  public fz = new Float64Array(12);
  public pfz = new Float64Array(8);

  public cartridgeId: CartridgeId = 'concorde_dj';
  public cartGainScale = 1.0;
  public cartCrosstalk = 0.1;
  public cartScan = 15.2e-6;
  public vtfGrams = 3.0;
  public antiskateGrams = 3.0;

  public preampId: PreampId = 'clean_riaa';
  public preampMode = 0;
  public preampDrive = 1.0;
  public bypassAB = false;

  public cond: SurfaceCondition = { ...DEFAULT_SURFACE_CONDITION };
  public scratchBuf = new Float64Array(MAX_SCRATCHES * 6);
  public scratchCountStored = 0;

  // Deck controls
  public powerOn = true;
  public motor = false;
  public baseRpm = RPM33;
  public pitchPercent = 0;
  public quartzLock = false;
  public reverse = false;
  public wSet = W33;
  public torqueKnob = 0.78;
  public brakeKnob = 0.15;

  // Hand & automation
  public hpOn = false;
  public hpT = 0;
  public rimOn = false;
  public rimT = 0;
  public cueUp = true;
  public hOn = false;
  public hAl = ALPHA_REST;
  public auto = 0;
  public autoAl = 0;

  public ru = new Float64Array(12);
  public kick = 0;
  public blown = 0;

  public tel = {
    nIn: 0,
    nOut: 0,
    loss: 0,
    cnt: 0,
    peakL: 0,
    peakR: 0,
    rmsSqL: 0,
    rmsSqR: 0,
    theta: 0,
    r: 0,
    err: 0,
    vg: 0,
    hc: 1,
    xg: 0,
    din: 0,
    dout: 0,
    lastNIn: 0,
    lastNOut: 0,
  };

  private scopeNeighbors = new Float32Array(5 * 120 * 2);

  constructor(fs: number) {
    this.fs = fs;
    this.fsF = fs;

    this.p = {
      vtf: 3.0e-3 * G_ACCEL,
      antiskate: 3.0,
      Lc: 0.65,
      Rc: 750,
      Cl: 200e-12,
      Rl: 47000,
      volume: 1.0,
      R: 15.2e-6,
    };

    this.rawEq = bilinear([1 / G1K, (T1 + T3) / G1K, (T1 * T3) / G1K], [1, T2, 0], fs);
    this.initSurfaceGeometry(12345);
    this.setCartridge('concorde_dj');
    this.setVtf(3.0);
    this.setAntiskate(3.0);
    this.setPreamp('clean_riaa');

    this.al = ALPHA_REST;
    this.zb = 5e-3;
    this.zcue = 5e-3;
    this.s[28] = this.wSet;
  }

  private initSurfaceGeometry(seed: number): void {
    const r = createRng(seed);
    this.scratchCountStored = 0;
    for (let i = 0; i < 16; i++) {
      this.appendScratch(
        0.064 + r() * 0.068,
        0.004 + r() * 0.022,
        r() * TAU,
        (r() - 0.5) * 0.28,
        (1.6 + 3.6 * r()) * 1e-6,
        (18 + 20 * r()) * 1e-6
      );
    }
  }

  public appendScratch(
    r0: number,
    len: number,
    phi0: number,
    slant: number,
    depth: number,
    sig: number
  ): void {
    const idx = this.scratchCountStored < MAX_SCRATCHES ? this.scratchCountStored++ : 0;
    const off = idx * 6;
    this.scratchBuf[off] = Math.max(0.055, Math.min(0.145, r0));
    this.scratchBuf[off + 1] = Math.max(0.058, Math.min(0.148, r0 + len));
    this.scratchBuf[off + 2] = phi0;
    this.scratchBuf[off + 3] = phi0 + slant;
    this.scratchBuf[off + 4] = depth;
    this.scratchBuf[off + 5] = sig;
  }

  public addScratchAtCurrentOrRandom(): ScratchMark {
    const r = createRng((Date.now() ^ (this.scratchCountStored * 2654435761)) >>> 0);
    const curR = this.tel.r > 0.058 && this.tel.r < 0.146 ? this.tel.r : 0.075 + r() * 0.055;
    const r0 = Math.max(0.058, curR - 0.004);
    const len = 0.008 + r() * 0.016;
    const phi0 = (this.tel.theta % TAU) || r() * TAU;
    const slant = (r() - 0.5) * 0.24;
    const depth = (2.4 + 2.5 * r()) * 1e-6;
    const sig = (20 + 16 * r()) * 1e-6;
    this.appendScratch(r0, len, phi0, slant, depth, sig);
    this.cond.pureHiFi = false;
    this.cond.scratchesCount = Math.min(MAX_SCRATCHES, Math.max(this.cond.scratchesCount, this.scratchCountStored));
    return { r0, r1: r0 + len, phi0, phi1: phi0 + slant, depth, width: sig };
  }

  public getActiveScratches(): ScratchMark[] {
    if (this.cond.pureHiFi) return [];
    const count = Math.min(this.scratchCountStored, Math.round(this.cond.scratchesCount));
    const out: ScratchMark[] = [];
    for (let i = 0; i < count; i++) {
      const o = i * 6;
      out.push({
        r0: this.scratchBuf[o],
        r1: this.scratchBuf[o + 1],
        phi0: this.scratchBuf[o + 2],
        phi1: this.scratchBuf[o + 3],
        depth: this.scratchBuf[o + 4],
        width: this.scratchBuf[o + 5],
      });
    }
    return out;
  }

  public setCartridge(id: CartridgeId): void {
    const c = CARTRIDGES[id] || CARTRIDGES.concorde_dj;
    this.cartridgeId = c.id;
    this.p.R = c.seat;
    this.p.Lc = c.Lc;
    this.p.Rc = c.Rc;
    this.p.Rl = c.Rl;
    this.cartGainScale = 0.88 + (c.outputMv - 3.2) * 0.06;
    this.cartCrosstalk = Math.pow(10, -c.crosstalkDb / 20);
    this.cartScan = c.scan;
    this.updateElectrical();
  }

  public setPreamp(id: PreampId): void {
    this.preampId = id;
    if (id === 'clean_riaa') {
      this.preampMode = 0;
      this.preampEq = [1, 0, 0, 0, 0];
    } else if (id === 'dj_internal') {
      this.preampMode = 1;
      this.preampEq = peakingEq(85, 0.85, 1.8, this.fs);
    } else if (id === 'warm_tube') {
      this.preampMode = 2;
      this.preampEq = peakingEq(175, 0.72, 1.5, this.fs);
    } else {
      this.preampMode = 3;
      this.preampEq = [1, 0, 0, 0, 0];
    }
    this.pfz.fill(0);
  }

  public setVtf(grams: number): void {
    this.vtfGrams = Math.max(0.5, Math.min(4.5, grams));
    this.p.vtf = this.vtfGrams * 1e-3 * G_ACCEL;
  }

  public setAntiskate(grams: number): void {
    this.antiskateGrams = Math.max(0, Math.min(4.0, grams));
    this.p.antiskate = this.antiskateGrams;
  }

  public setCapacitance(pf: number): void {
    this.p.Cl = Math.max(50, Math.min(600, pf)) * 1e-12;
    this.updateElectrical();
  }

  private updateElectrical(): void {
    const { Lc, Rc, Cl, Rl } = this.p;
    const k = 1 + Rc / Rl;
    this.lcr = bilinear([1, 0, 0], [1, (Lc / Rl + Rc * Cl) / k, (Lc * Cl) / k], this.fs);
  }

  private recomputeTargetW(): void {
    const pitchFactor = this.quartzLock ? 1.0 : 1.0 + this.pitchPercent / 100;
    const dir = this.reverse ? -1 : 1;
    this.wSet = dir * ((TAU * this.baseRpm) / 60) * pitchFactor;
  }

  public setRecord(rec: RecordCutData | null): void {
    this.rec = rec;
    this.fz.fill(0);
    this.pfz.fill(0);
    this.s[30] = 0; // thGroove
    this.s[31] = 0; // dropImp
    this.cueUp = true;
    this.zb = 5e-3;
    this.zcue = 5e-3;
    this.initSurfaceGeometry(rec ? Math.max(1, rec.n & 0x7fffffff) : 12345);
  }

  public seamlessUpdateRecord(rec: RecordCutData): void {
    // Hot-swap full vinyl side while Track 1 keeps playing uninterrupted
    this.rec = rec;
  }

  public setPower(on: boolean): void {
    this.powerOn = !!on;
  }

  public setMotor(on: boolean): void {
    this.motor = !!on;
  }

  public setBaseRpm(rpm: number): void {
    this.baseRpm = rpm;
    this.recomputeTargetW();
  }

  public setPitchPercent(pct: number): void {
    this.pitchPercent = Math.max(-50, Math.min(50, pct));
    this.recomputeTargetW();
  }

  public setQuartzLock(on: boolean): void {
    this.quartzLock = !!on;
    this.recomputeTargetW();
  }

  public setReverse(rev: boolean): void {
    this.reverse = !!rev;
    this.recomputeTargetW();
  }

  public setTorque(norm: number): void {
    this.torqueKnob = Math.max(0, Math.min(1, norm));
  }

  public setBrake(norm: number): void {
    this.brakeKnob = Math.max(0, Math.min(1, norm));
  }

  public setCue(up: boolean): void {
    this.cueUp = !!up;
    this.auto = 0;
    this.hOn = false;
  }

  public hand(on: boolean, al = this.al): void {
    this.auto = 0;
    if (on) {
      this.hOn = true;
      this.cueUp = true;
      this.hAl = Math.max(ALPHA_MIN, Math.min(ALPHA_REST, al));
    } else {
      this.hOn = false;
      this.al = Math.max(ALPHA_MIN, Math.min(ALPHA_REST, al));
      this.cueUp = al >= ALPHA_REST - 0.02;
    }
  }

  public cueTo(al: number): void {
    this.auto = 1;
    this.autoAl = Math.max(ALPHA_MIN, Math.min(ALPHA_REST, al));
    this.cueUp = true;
    this.hOn = true;
    this.hAl = this.al;
  }

  public jumpToRadius(rMeters: number): void {
    const al = alphaForRadius(Math.max(0.0535, Math.min(0.1485, rMeters)));
    this.cueTo(al);
  }

  public platterHand(on: boolean): void {
    this.hpOn = !!on;
    this.hpT = this.thp;
  }

  public platterMove(dTheta: number): void {
    this.hpT += dTheta;
  }

  public platterRimHand(on: boolean): void {
    this.rimOn = !!on;
    this.rimT = this.thPlatter;
  }

  public platterRimMove(dTheta: number): void {
    this.rimT += dTheta;
  }

  public spinBack(impulse = 26): void {
    this.wp -= impulse;
  }

  public bump(strength = 1.5): void {
    this.kick += strength;
  }

  public updateSurfaceCondition(partial: Partial<SurfaceCondition>): void {
    Object.assign(this.cond, partial);
  }

  public process(outL: Float32Array, outR: Float32Array, n: number): void {
    process(this, outL, outR, n);
  }

  public telemetry(load = 0, recSeq = 0, includeScope = false): TelemetryData {
    const t = this.tel;
    const c = Math.max(1, t.cnt);
    const nominalW = (TAU * this.baseRpm) / 60;
    const effectiveRpm = (this.wp * 60) / TAU;
    const effectivePitchPct = nominalW > 0 ? ((Math.abs(this.wp) - nominalW) / nominalW) * 100 : 0;

    const out: TelemetryData = {
      thp: this.thp,
      wp: this.wp,
      thPlatter: this.thPlatter,
      wPlatter: this.wPlatter,
      al: this.al,
      zb: this.zb,
      ze: 0,
      xi: 0,
      cueUp: this.cueUp,
      motor: this.motor,
      power: this.powerOn,
      reverse: this.reverse,
      hand: this.hOn,
      auto: this.auto,
      theta: t.theta,
      r: t.r,
      err: 0,
      vg: t.vg,
      hc: t.hc,
      xg: t.xg,
      nIn: t.nIn / c,
      nOut: t.nOut / c,
      loss: t.loss / c,
      peakL: t.peakL,
      peakR: t.peakR,
      rmsL: Math.sqrt(t.rmsSqL / c),
      rmsR: Math.sqrt(t.rmsSqR / c),
      load,
      recSeq,
      effectiveRpm,
      effectivePitchPct,
      inProgram: !!(this.rec && t.theta > 0 && t.theta < this.rec.thetaLock),
      inLockedGroove: !!(this.rec && t.theta >= this.rec.thetaLock),
    };

    if (includeScope) {
      out.microscope = this.getMicroscopeSnapshot();
    }

    t.nIn = 0;
    t.nOut = 0;
    t.loss = 0;
    t.cnt = 0;
    t.peakL = 0;
    t.peakR = 0;
    t.rmsSqL = 0;
    t.rmsSqR = 0;
    return out;
  }

  public getMicroscopeSnapshot(): MicroscopeSnapshot {
    const rec = this.rec;
    const rows = 5;
    const cols = 120;
    const span = 360;
    const neighbors = this.scopeNeighbors;
    if (rec) {
      const th = this.tel.theta;
      const s0 = (th * rec.spr) / TAU;
      const rg0 = grooveRadius(rec.rTab, th);
      const half = (rows - 1) / 2;
      for (let g = 0; g < rows; g++) {
        for (let c = 0; c < cols; c++) {
          const ds = ((c / (cols - 1)) * 2 - 1) * span;
          const thg = th + (g - half) * TAU + (ds * TAU) / rec.spr;
          const i = Math.round(s0 + (g - half) * rec.spr + ds);
          const o = (g * cols + c) * 2;
          if (thg < 0 || thg > rec.thetaEnd || i < 0 || i >= rec.n) {
            neighbors[o] = NaN;
            neighbors[o + 1] = NaN;
          } else {
            const rc = grooveRadius(rec.rTab, thg) - rg0;
            neighbors[o] = rc - rec.W + SQ2 * rec.vinylL[i] * 12e-6;
            neighbors[o + 1] = rc + rec.W + SQ2 * rec.vinylR[i] * 12e-6;
          }
        }
      }
    } else {
      neighbors.fill(NaN);
    }

    return {
      xg: this.tel.xg,
      hc: this.tel.hc,
      din: this.tel.din,
      dout: this.tel.dout,
      nIn: this.tel.lastNIn,
      nOut: this.tel.lastNOut,
      seatR: this.p.R,
      scanR: this.cartScan,
      grooveW: rec ? rec.W : 30e-6,
      mistracking: !this.cueUp && this.vtfGrams < 1.0,
      vg: this.tel.vg,
      pinchLift: 0,
      neighbors: new Float32Array(neighbors),
    };
  }

  get thp(): number { return this.s[0]; }
  set thp(v: number) { this.s[0] = v; }
  get wp(): number { return this.s[1]; }
  set wp(v: number) { this.s[1] = v; }
  get al(): number { return this.s[2]; }
  set al(v: number) { this.s[2] = v; }
  get zb(): number { return this.s[4]; }
  set zb(v: number) { this.s[4] = v; }
  get zcue(): number { return this.s[18]; }
  set zcue(v: number) { this.s[18] = v; }
  get thPlatter(): number { return this.s[26]; }
  set thPlatter(v: number) { this.s[26] = v; }
  get wPlatter(): number { return this.s[27]; }
  set wPlatter(v: number) { this.s[27] = v; }
  get wSetSmooth(): number { return this.s[28]; }
  set wSetSmooth(v: number) { this.s[28] = v; }
  get bypassMix(): number { return this.s[29]; }
  set bypassMix(v: number) { this.s[29] = v; }
  get thGroove(): number { return this.s[30]; }
  set thGroove(v: number) { this.s[30] = v; }
}
