// Dedicated AudioWorkletProcessor running the entire groove-to-preamp physics chain.
import { Engine } from '../dsp/engine.ts';
import { GROOVE_W, TAB_PER_REV, TAU, alphaForRadius, stylusXY } from '../dsp/constants.ts';
import { RecordCutData } from '../types/vinyl.ts';

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, processorCtor: new () => AudioWorkletProcessor): void;
declare const sampleRate: number;

function makeWarmupRecord(): RecordCutData {
  const fs = 8000;
  const spr = fs * 1.8;
  const K = 16 * TAB_PER_REV + 1;
  const rTab = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    rTab[k] = 0.146 - Math.min(k / TAB_PER_REV, 14.5) * 0.0003;
  }
  const thetaEnd = ((K - 1) * TAU) / TAB_PER_REV;
  const n = Math.ceil((thetaEnd * spr) / TAU);
  const vinylL = new Float32Array(n);
  const vinylR = new Float32Array(n);
  const refL = new Float32Array(n);
  const refR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = 0.2 * Math.sin(i * 0.07);
    vinylL[i] = v;
    vinylR[i] = v;
    refL[i] = v;
    refR[i] = v;
  }
  return {
    fs,
    spr,
    n,
    vinylL,
    vinylR,
    refL,
    refR,
    rTab,
    thetaEnd,
    thetaLock: thetaEnd - TAU,
    W: GROOVE_W,
    Vfs: 0.3,
    deEssDb: 0,
    truncated: false,
    tracks: [],
    vis: { data: new Uint8Array(64), cols: 8, rows: 8 },
    title: 'Warmup',
    durationSec: 10,
  };
}

function warmupJit(fs: number): void {
  const rec = makeWarmupRecord();
  const e = new Engine(fs);
  const a = new Float32Array(128);
  const b = new Float32Array(128);
  const run = (secs: number) => {
    const blocks = Math.ceil((secs * fs) / 128);
    for (let i = 0; i < blocks; i++) e.process(a, b, 128);
  };
  const drop = (r: number) => {
    e.al = alphaForRadius(r);
    e.zb = 0.3e-3;
    e.zcue = 0.3e-3;
    e.cueUp = false;
    e.hOn = false;
    e.auto = 0;
  };
  e.setRecord(rec);
  run(0.03);
  e.setMotor(true);
  e.wp = e.wSet;
  e.wPlatter = e.wSet;
  drop(0.1445);
  run(0.25);
  e.platterHand(true);
  for (let i = 0; i < 16; i++) {
    e.platterMove(i < 8 ? -0.05 : 0.05);
    run(0.004);
  }
  e.platterHand(false);
  e.bump(3.5);
  run(0.08);
  e.hand(true, e.al + 0.02);
  run(0.05);
  e.hand(false, e.al);
  run(0.06);
  e.cueTo(e.al - 0.01);
  run(0.05);
  const rl = rec.rTab[rec.rTab.length - 1];
  const [sx, sy] = stylusXY(alphaForRadius(rl));
  drop(rl);
  e.thp = rec.thetaEnd - 0.4 - Math.atan2(sy, sx);
  run(0.16);
  e.setVtf(0.6);
  e.setCartridge('at_vmn95sh');
  e.setPreamp('warm_tube');
  drop(0.143);
  run(0.1);
  e.setMotor(false);
  e.setCue(true);
  run(0.04);
}

class TurntableWorklet extends AudioWorkletProcessor {
  private e: Engine;
  private count = 0;
  private recSeq = 0;
  private scopeOn = false;
  private visStream = false;
  private tick = 0;
  private busy = 0;
  private frames = 0;
  private load = 0;
  private recording = false;
  private scratchFallback = new Float32Array(128);
  private waveRingL = new Float32Array(256);
  private waveRingR = new Float32Array(256);
  private waveSnapL = new Float32Array(256);
  private waveSnapR = new Float32Array(256);
  private wavePtr = 0;
  private now: () => number;

  constructor() {
    super();
    this.now =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? () => performance.now()
        : () => Date.now();
    try {
      warmupJit(sampleRate);
    } catch (err) {
      this.port.postMessage({ t: 'log', msg: 'warmup failed: ' + String(err) });
    }
    this.e = new Engine(sampleRate);
    this.port.onmessage = (ev: MessageEvent) => this.onMsg(ev.data);
    this.port.postMessage({
      t: 'ready',
      os: this.e.OS,
      fs: sampleRate,
      scratches: this.e.getActiveScratches(),
    });
  }

  private onMsg(m: Record<string, any>): void {
    const e = this.e;
    switch (m.t) {
      case 'record':
        e.setRecord(m.rec);
        this.recSeq = m.seq ?? 0;
        break;
      case 'recordSeamless':
        e.seamlessUpdateRecord(m.rec);
        this.recSeq = m.seq ?? 0;
        break;
      case 'power':
        e.setPower(m.on);
        break;
      case 'motor':
        e.setMotor(m.on);
        break;
      case 'rpm':
        e.setBaseRpm(m.rpm);
        break;
      case 'pitch':
        e.setPitchPercent(m.pct);
        break;
      case 'quartz':
        e.setQuartzLock(m.on);
        break;
      case 'reverse':
        e.setReverse(m.on);
        break;
      case 'torque':
        e.setTorque(m.val);
        break;
      case 'brake':
        e.setBrake(m.val);
        break;
      case 'cue':
        e.setCue(m.up);
        break;
      case 'hand':
        e.hand(m.on, m.al);
        break;
      case 'cueTo':
        e.cueTo(m.al);
        break;
      case 'jumpR':
        e.jumpToRadius(m.r);
        break;
      case 'platter':
        e.platterHand(m.on);
        break;
      case 'platterMove':
        e.platterMove(m.d);
        break;
      case 'rim':
        e.platterRimHand(m.on);
        break;
      case 'rimMove':
        e.platterRimMove(m.d);
        break;
      case 'spinBack':
        e.spinBack(m.impulse ?? 26);
        break;
      case 'bump':
        e.bump(m.s ?? 1.8);
        break;
      case 'cartridge':
        e.setCartridge(m.id);
        break;
      case 'preamp':
        e.setPreamp(m.id);
        break;
      case 'preampDrive':
        e.preampDrive = m.val;
        break;
      case 'bypassAB':
        e.bypassAB = !!m.on;
        break;
      case 'vtf':
        e.setVtf(m.grams);
        break;
      case 'antiskate':
        e.setAntiskate(m.grams);
        break;
      case 'capacitance':
        e.setCapacitance(m.pf);
        break;
      case 'volume':
        e.p.volume = m.val;
        break;
      case 'surface':
        e.updateSurfaceCondition(m.cond);
        this.port.postMessage({ t: 'scratchAdded', scratches: e.getActiveScratches() });
        break;
      case 'addScratch': {
        const mark = e.addScratchAtCurrentOrRandom();
        this.port.postMessage({ t: 'scratchAdded', mark, scratches: e.getActiveScratches() });
        break;
      }
      case 'scope':
        this.scopeOn = !!m.on;
        break;
      case 'visStream':
        this.visStream = !!m.on;
        break;
      case 'rec':
        this.recording = !!m.on;
        break;
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] || this.scratchFallback;

    const t0 = this.now();
    this.e.process(L, R, L.length);
    this.busy += this.now() - t0;
    this.frames += L.length;
    this.count += L.length;

    if (this.visStream) {
      let p = this.wavePtr;
      for (let i = 0; i < L.length; i++) {
        this.waveRingL[p] = L[i];
        this.waveRingR[p] = R[i];
        p = (p + 1) & 255;
      }
      this.wavePtr = p;
    }

    if (this.recording) {
      // Copy render quantum (128 samples) for lossless post-preamp capture
      const capL = new Float32Array(L);
      const capR = new Float32Array(R);
      this.port.postMessage(
        { t: 'recChunk', L: capL, R: capR },
        [capL.buffer, capR.buffer]
      );
    }

    if (this.count >= 768) {
      this.count = 0;
      if (this.frames >= sampleRate / 2) {
        this.load = this.busy / 1000 / (this.frames / sampleRate);
        this.busy = 0;
        this.frames = 0;
      }
      const includeScope = this.scopeOn && (this.tick++ & 1) === 0;
      const tel = this.e.telemetry(this.load, this.recSeq, includeScope);
      if (this.visStream) {
        const p = this.wavePtr;
        for (let k = 0; k < 256; k++) {
          const idx = (p + k) & 255;
          this.waveSnapL[k] = this.waveRingL[idx];
          this.waveSnapR[k] = this.waveRingR[idx];
        }
        tel.waveL = this.waveSnapL;
        tel.waveR = this.waveSnapR;
      }
      this.port.postMessage({ t: 'tel', tel });
    }
    return true;
  }
}

registerProcessor('rp8000-turntable', TurntableWorklet);
