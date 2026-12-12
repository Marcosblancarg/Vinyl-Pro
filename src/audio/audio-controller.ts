import workletCode from './generated/turntable-worklet.js?raw';
import {
  CartridgeId,
  PreampId,
  RecordCutData,
  ScratchMark,
  SurfaceCondition,
  TelemetryData,
} from '../types/vinyl.ts';
import { generateSynthDemo } from '../dsp/synth-demo.ts';
import { CoverArtData, extractCoverArt } from '../dsp/cover-art.ts';
import { alphaForRadius, R_PROGRAM, R_PROGRAM_MIN } from '../dsp/constants.ts';

export interface LatheProgressEvent {
  pct: number;
  stage: string;
  title: string;
}

export interface RecordedTake {
  L: Float32Array;
  R: Float32Array;
  sampleRate: number;
  durationSec: number;
}

export class AudioController {
  public ctx: AudioContext | null = null;
  public worklet: AudioWorkletNode | null = null;
  public sampleRate = 48000;
  public currentRecord: RecordCutData | null = null;
  public scratches: ScratchMark[] = [];

  private latheWorker: Worker;
  private cutSeq = 0;
  private cutIsUserTrack = false;
  private pendingCoverArt: CoverArtData | null = null;
  private recSeq = 0;
  private isRecording = false;
  private recChunksL: Float32Array[] = [];
  private recChunksR: Float32Array[] = [];
  private recTotalSamples = 0;

  public onReady?: (sampleRate: number, os: number) => void;
  public onTelemetry?: (tel: TelemetryData) => void;
  public onLatheProgress?: (ev: LatheProgressEvent) => void;
  public onRecordCut?: (rec: RecordCutData, isUserTrack: boolean, coverArt: CoverArtData | null) => void;
  public onLatheError?: (msg: string) => void;
  public onScratchesChanged?: (scratches: ScratchMark[]) => void;

  constructor() {
    this.latheWorker = new Worker(new URL('../workers/lathe.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.latheWorker.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.id !== this.cutSeq) return;
      if (m.type === 'progress') {
        this.onLatheProgress?.({ pct: m.pct, stage: m.stage, title: '' });
      } else if (m.type === 'done') {
        const rec: RecordCutData = m.record;
        this.currentRecord = rec;
        this.sendRecordToWorklet(rec);
        this.onRecordCut?.(rec, this.cutIsUserTrack, this.pendingCoverArt);
      } else if (m.type === 'error') {
        this.onLatheError?.(m.message || 'Lathe worker error');
      }
    };
  }

  public async init(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctx({
      latencyHint: 'interactive',
      sampleRate: 48000,
    });
    this.sampleRate = this.ctx.sampleRate;

    const blob = new Blob([workletCode], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      await this.ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }

    this.worklet = new AudioWorkletNode(this.ctx, 'rp8000-turntable', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.worklet.connect(this.ctx.destination);

    this.worklet.port.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.t === 'ready') {
        this.onReady?.(m.fs, m.os);
        if (m.scratches) {
          this.scratches = m.scratches;
          this.onScratchesChanged?.(this.scratches);
        }
        if (this.currentRecord) {
          this.sendRecordToWorklet(this.currentRecord);
        }
      } else if (m.t === 'tel') {
        this.onTelemetry?.(m.tel);
      } else if (m.t === 'recChunk' && this.isRecording) {
        this.recChunksL.push(m.L);
        this.recChunksR.push(m.R);
        this.recTotalSamples += m.L.length;
      } else if (m.t === 'scratchAdded') {
        this.scratches = m.scratches || [];
        this.onScratchesChanged?.(this.scratches);
      } else if (m.t === 'log') {
        console.warn('[Worklet]', m.msg);
      }
    };
  }

  public async ensureResumed(): Promise<void> {
    if (!this.ctx) await this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  public cutDemoTrack(): void {
    const demo = generateSynthDemo(this.sampleRate);
    this.pendingCoverArt = null;
    this.dispatchCut(demo.L, demo.R, this.sampleRate, demo.title, false);
  }

  public async loadAudioBuffer(input: ArrayBuffer | Uint8Array, fileName: string): Promise<void> {
    await this.ensureResumed();
    if (!this.ctx) throw new Error('AudioContext not initialized');
    const cleanName = fileName.replace(/\.[^.]+$/, '');
    this.onLatheProgress?.({ pct: 2, stage: 'Decoding audio stream', title: cleanName });

    const rawAb =
      input instanceof ArrayBuffer
        ? input.slice(0)
        : (input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer);

    let coverArt: CoverArtData | null = null;
    try {
      coverArt = extractCoverArt(new Uint8Array(rawAb));
    } catch {
      coverArt = null;
    }

    const decoded = await this.ctx.decodeAudioData(rawAb);
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : ch0;

    const L = new Float32Array(ch0);
    const R = new Float32Array(ch1);

    this.pendingCoverArt = coverArt;
    this.dispatchCut(L, R, decoded.sampleRate, cleanName, true);
  }

  private dispatchCut(
    L: Float32Array,
    R: Float32Array,
    sampleRate: number,
    title: string,
    isUserTrack: boolean
  ): void {
    this.cutSeq++;
    this.cutIsUserTrack = isUserTrack;
    this.onLatheProgress?.({ pct: 5, stage: 'Starting mastering lathe', title });
    this.latheWorker.postMessage(
      { id: this.cutSeq, L, R, sampleRate, title },
      [L.buffer, R.buffer]
    );
  }

  private sendRecordToWorklet(rec: RecordCutData): void {
    if (!this.worklet || rec.vinylL.byteLength === 0) return;
    this.recSeq++;
    const rTabClone = new Float64Array(rec.rTab);
    const visClone = new Uint8Array(rec.vis.data);
    const payload: RecordCutData = {
      ...rec,
      rTab: rTabClone,
      vis: { ...rec.vis, data: visClone },
    };
    const transfers = Array.from(
      new Set<ArrayBuffer>([
        payload.vinylL.buffer as ArrayBuffer,
        payload.vinylR.buffer as ArrayBuffer,
        payload.refL.buffer as ArrayBuffer,
        payload.refR.buffer as ArrayBuffer,
        rTabClone.buffer as ArrayBuffer,
        visClone.buffer as ArrayBuffer,
      ])
    );
    this.worklet.port.postMessage({ t: 'record', rec: payload, seq: this.recSeq }, transfers);
  }

  private post(msg: Record<string, unknown>): void {
    this.worklet?.port.postMessage(msg);
  }

  // Deck controls
  public setPower(on: boolean): void { this.post({ t: 'power', on }); }
  public setMotor(on: boolean): void { this.post({ t: 'motor', on }); }
  public setRpm(rpm: number): void { this.post({ t: 'rpm', rpm }); }
  public setPitch(pct: number): void { this.post({ t: 'pitch', pct }); }
  public setQuartz(on: boolean): void { this.post({ t: 'quartz', on }); }
  public setReverse(on: boolean): void { this.post({ t: 'reverse', on }); }
  public setTorque(val: number): void { this.post({ t: 'torque', val }); }
  public setBrake(val: number): void { this.post({ t: 'brake', val }); }
  public setCue(up: boolean): void { this.post({ t: 'cue', up }); }
  public hand(on: boolean, al: number): void { this.post({ t: 'hand', on, al }); }
  public cueTo(al: number): void { this.post({ t: 'cueTo', al }); }
  public cueToProgress(norm01: number): void {
    const r = R_PROGRAM - Math.max(0, Math.min(1, norm01)) * (R_PROGRAM - R_PROGRAM_MIN) * 0.85;
    this.cueTo(alphaForRadius(r));
  }
  public jumpToRadius(r: number): void { this.post({ t: 'jumpR', r }); }
  public platterHand(on: boolean): void { this.post({ t: 'platter', on }); }
  public platterMove(d: number): void { this.post({ t: 'platterMove', d }); }
  public rimHand(on: boolean): void { this.post({ t: 'rim', on }); }
  public rimMove(d: number): void { this.post({ t: 'rimMove', d }); }
  public spinBack(impulse = 26): void { this.post({ t: 'spinBack', impulse }); }
  public bump(s = 1.8): void { this.post({ t: 'bump', s }); }
  public setCartridge(id: CartridgeId): void { this.post({ t: 'cartridge', id }); }
  public setPreamp(id: PreampId): void { this.post({ t: 'preamp', id }); }
  public setPreampDrive(val: number): void { this.post({ t: 'preampDrive', val }); }
  public setBypassAB(on: boolean): void { this.post({ t: 'bypassAB', on }); }
  public setVtf(grams: number): void { this.post({ t: 'vtf', grams }); }
  public setAntiskate(grams: number): void { this.post({ t: 'antiskate', grams }); }
  public setCapacitance(pf: number): void { this.post({ t: 'capacitance', pf }); }
  public setVolume(val: number): void { this.post({ t: 'volume', val }); }
  public setSurfaceCondition(cond: Partial<SurfaceCondition>): void { this.post({ t: 'surface', cond }); }
  public addScratch(): void { this.post({ t: 'addScratch' }); }
  public setScopeEnabled(on: boolean): void { this.post({ t: 'scope', on }); }

  // Live post-preamp recording
  public startRecording(): void {
    this.recChunksL = [];
    this.recChunksR = [];
    this.recTotalSamples = 0;
    this.isRecording = true;
    this.post({ t: 'rec', on: true });
  }

  public getRecordingDurationSec(): number {
    return this.recTotalSamples / this.sampleRate;
  }

  public stopRecording(): RecordedTake {
    this.isRecording = false;
    this.post({ t: 'rec', on: false });
    const total = this.recTotalSamples;
    const L = new Float32Array(total);
    const R = new Float32Array(total);
    let offset = 0;
    for (let i = 0; i < this.recChunksL.length; i++) {
      const cL = this.recChunksL[i];
      const cR = this.recChunksR[i];
      L.set(cL, offset);
      R.set(cR, offset);
      offset += cL.length;
    }
    this.recChunksL = [];
    this.recChunksR = [];
    this.recTotalSamples = 0;
    return {
      L,
      R,
      sampleRate: this.sampleRate,
      durationSec: total / this.sampleRate,
    };
  }
}
