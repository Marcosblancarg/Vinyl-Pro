import workletCode from './generated/turntable-worklet.js?raw';
import {
  CartridgeId,
  DiscSide,
  DiscSidesState,
  PreampId,
  RecordCutData,
  ScratchMark,
  SurfaceCondition,
  TelemetryData,
} from '../types/vinyl.ts';
import { generateSynthDemo } from '../dsp/synth-demo.ts';
import { CoverArtData, extractCoverArt } from '../dsp/cover-art.ts';
import { CutTrackInput, MAX_SIDE_SEC, SIDE_OVERHEAD_SEC, TRACK_GAP_SEC } from '../dsp/cut.ts';
import { alphaForRadius, R_PROGRAM, R_PROGRAM_MIN } from '../dsp/constants.ts';

function resampleLinear(src: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (srcRate === dstRate) return src;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(src.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const f = pos - i0;
    const s0 = src[i0] ?? 0;
    const s1 = src[Math.min(src.length - 1, i0 + 1)] ?? s0;
    out[i] = s0 + f * (s1 - s0);
  }
  return out;
}

export interface VinylSideItem {
  name: string;
  read: () => Promise<ArrayBuffer | Uint8Array>;
}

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

const IS_MOBILE =
  typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const EFFECTIVE_MAX_SIDE_SEC = IS_MOBILE ? 12 * 60 : MAX_SIDE_SEC;

export class AudioController {
  public ctx: AudioContext | null = null;
  public worklet: AudioWorkletNode | null = null;
  public sampleRate = 48000;
  public currentRecord: RecordCutData | null = null;
  public scratches: ScratchMark[] = [];
  public activeSide: DiscSide = 'A';
  public hasSideB = false;
  public isFlipping = false;

  private latheWorker: Worker;
  private cutSeq = 0;
  private sideLoadSeq = 0;
  private cutIsUserTrack = false;
  private motorExpected = false;
  private visibilityHooked = false;
  private pendingCoverArt: CoverArtData | null = null;
  private sideSources: Record<
    DiscSide,
    {
      folderName: string;
      title: string;
      items: VinylSideItem[];
      preSlicedTracks?: CutTrackInput[];
      coverArt: CoverArtData | null;
    } | null
  > = { A: null, B: null };
  private cachedFirstSideB: {
    L: Float32Array;
    R: Float32Array;
    sampleRate: number;
    title: string;
    coverArt: CoverArtData | null;
  } | null = null;
  private sideTrackCounts: Record<DiscSide, number> = { A: 0, B: 0 };
  private sideTitles: Record<DiscSide, string> = { A: '', B: '' };
  private currentSideItemsA: VinylSideItem[] = [];
  private currentFolderName = '';
  private recSeq = 0;
  private isRecording = false;
  private recChunksL: Float32Array[] = [];
  private recChunksR: Float32Array[] = [];
  private recTotalSamples = 0;

  public onReady?: (sampleRate: number, os: number) => void;
  public onTelemetry?: (tel: TelemetryData) => void;
  public onLatheProgress?: (ev: LatheProgressEvent) => void;
  public onRecordCut?: (rec: RecordCutData, isUserTrack: boolean, coverArt: CoverArtData | null) => void;
  public onFlipRecordCut?: (rec: RecordCutData, side: DiscSide, coverArt: CoverArtData | null) => void;
  public onDiscSidesChanged?: (state: DiscSidesState) => void;
  public onSideProgress?: (msg: string) => void;
  public onSideReady?: (rec: RecordCutData) => void;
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
        if (m.seamless || m.flip) {
          const txt = m.flip
            ? `Flipping to Side ${this.activeSide}... ${Math.round(m.pct)}%`
            : `Cutting Full Side ${this.activeSide}... ${Math.round(m.pct)}%`;
          this.onSideProgress?.(txt);
        } else {
          this.onLatheProgress?.({ pct: m.pct, stage: m.stage, title: '' });
        }
      } else if (m.type === 'done') {
        const rec: RecordCutData = m.record;
        this.currentRecord = rec;
        this.sendRecordToWorklet(rec, !!m.seamless);

        // Catch physical groove-pitch overflow on Side A (if spiral ran out before duration cap)
        if (this.activeSide === 'A' && !this.hasSideB && rec.truncated && this.currentSideItemsA.length > 1) {
          const fit = Math.max(1, rec.completeTrackCount ?? rec.tracks.length);
          if (fit < this.currentSideItemsA.length) {
            const overflow = this.currentSideItemsA.slice(fit);
            if (this.sideSources.A) {
              this.sideSources.A.items = this.currentSideItemsA.slice(0, fit);
            }
            this.sideSources.B = {
              folderName: this.currentFolderName,
              title: `${this.currentFolderName} — Side B`,
              items: overflow,
              coverArt: this.sideSources.A?.coverArt ?? this.pendingCoverArt,
            };
            this.hasSideB = true;
            this.sideTrackCounts.A = fit;
            this.sideTrackCounts.B = overflow.length;
            this.sideTitles.B = `${this.currentFolderName} — Side B`;
            this.emitSidesState();
          }
        }

        if (m.seamless) {
          this.onSideProgress?.('');
          this.sideTrackCounts[this.activeSide] = rec.tracks.length;
          this.emitSidesState();
          this.onSideReady?.(rec);
        } else if (m.flip) {
          this.onSideProgress?.('');
          this.onFlipRecordCut?.(rec, this.activeSide, this.pendingCoverArt);
        } else {
          this.onRecordCut?.(rec, this.cutIsUserTrack, this.pendingCoverArt);
        }
      } else if (m.type === 'error') {
        this.onSideProgress?.('');
        this.isFlipping = false;
        this.emitSidesState();
        this.onLatheError?.(m.message || 'Lathe worker error');
      }
    };
  }

  private emitSidesState(): void {
    this.onDiscSidesChanged?.({
      activeSide: this.activeSide,
      hasSideB: this.hasSideB,
      isFlipping: this.isFlipping,
      sideATitle: this.sideTitles.A,
      sideBTitle: this.sideTitles.B,
      sideATrackCount: this.sideTrackCounts.A,
      sideBTrackCount: this.sideTrackCounts.B,
    });
  }

  private resetSidesState(): void {
    this.activeSide = 'A';
    this.hasSideB = false;
    this.isFlipping = false;
    this.sideSources = { A: null, B: null };
    this.cachedFirstSideB = null;
    this.sideTrackCounts = { A: 0, B: 0 };
    this.sideTitles = { A: '', B: '' };
    this.currentSideItemsA = [];
    this.currentFolderName = '';
    this.emitSidesState();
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

    this.ctx.onstatechange = () => {
      if (this.motorExpected && this.ctx && this.ctx.state !== 'running') {
        void this.ctx.resume().catch(() => {});
      }
    };

    if (!this.visibilityHooked && typeof document !== 'undefined') {
      this.visibilityHooked = true;
      document.addEventListener('visibilitychange', () => {
        if (this.motorExpected && this.ctx && this.ctx.state !== 'running') {
          void this.ctx.resume().catch(() => {});
        }
      });
    }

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
    this.sideLoadSeq++;
    this.onSideProgress?.('');
    this.resetSidesState();
    const demo = generateSynthDemo(this.sampleRate);
    this.pendingCoverArt = null;
    this.dispatchCut([{ L: demo.L, R: demo.R, title: demo.title }], this.sampleRate, undefined, false, false);
  }

  private async decodeRawInput(
    input: ArrayBuffer | Uint8Array
  ): Promise<{ L: Float32Array; R: Float32Array; sampleRate: number; coverArt: CoverArtData | null }> {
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

    const decoded = await this.ctx!.decodeAudioData(rawAb);
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : ch0;
    return {
      L: new Float32Array(ch0),
      R: new Float32Array(ch1),
      sampleRate: decoded.sampleRate,
      coverArt,
    };
  }

  public async loadAudioBuffer(input: ArrayBuffer | Uint8Array, fileName: string): Promise<void> {
    await this.ensureResumed();
    if (!this.ctx) throw new Error('AudioContext not initialized');
    this.sideLoadSeq++;
    this.onSideProgress?.('');
    this.resetSidesState();
    const cleanName = fileName.replace(/\.[^.]+$/, '');
    this.onLatheProgress?.({ pct: 2, stage: 'Decoding audio stream', title: cleanName });

    const { L, R, sampleRate, coverArt } = await this.decodeRawInput(input);
    this.pendingCoverArt = coverArt;

    // Split a single long audio file (> max side capacity) across Side A and Side B automatically
    if (L.length / sampleRate > EFFECTIVE_MAX_SIDE_SEC + 10) {
      const splitSample = Math.round(EFFECTIVE_MAX_SIDE_SEC * sampleRate);
      const partAL = L.slice(0, splitSample);
      const partAR = R.slice(0, splitSample);
      const endB = Math.min(L.length, splitSample * 2);
      const partBL = L.slice(splitSample, endB);
      const partBR = R.slice(splitSample, endB);

      this.sideSources.A = {
        folderName: cleanName,
        title: `${cleanName} — Side A`,
        items: [],
        preSlicedTracks: [{ L: new Float32Array(partAL), R: new Float32Array(partAR), title: `${cleanName} (Part 1)` }],
        coverArt,
      };
      this.sideSources.B = {
        folderName: cleanName,
        title: `${cleanName} — Side B`,
        items: [],
        preSlicedTracks: [{ L: partBL, R: partBR, title: `${cleanName} (Part 2)` }],
        coverArt,
      };
      this.hasSideB = true;
      this.sideTrackCounts = { A: 1, B: 1 };
      this.sideTitles = { A: `${cleanName} — Side A`, B: `${cleanName} — Side B` };
      this.emitSidesState();
      this.dispatchCut(
        [{ L: partAL, R: partAR, title: `${cleanName} (Part 1)` }],
        sampleRate,
        `${cleanName} — Side A`,
        true,
        false,
        false
      );
      return;
    }

    this.dispatchCut([{ L, R, title: cleanName }], sampleRate, undefined, true, false, false);
  }

  public async loadVinylSide(folderName: string, items: VinylSideItem[]): Promise<void> {
    if (items.length === 0) return;
    if (items.length === 1) {
      const buf = await items[0].read();
      await this.loadAudioBuffer(buf, items[0].name);
      return;
    }

    await this.ensureResumed();
    if (!this.ctx) throw new Error('AudioContext not initialized');

    const mySideSeq = ++this.sideLoadSeq;
    this.resetSidesState();
    this.currentFolderName = folderName;
    const cleanTitle = (name: string) => name.replace(/\.[^.]+$/, '');

    // 1. Decode & immediately cut Track 1 so it starts playing right away
    this.onLatheProgress?.({ pct: 2, stage: `Decoding Track 1/${items.length}`, title: cleanTitle(items[0].name) });
    const firstBytes = await items[0].read();
    if (mySideSeq !== this.sideLoadSeq) return;
    const first = await this.decodeRawInput(firstBytes);
    if (mySideSeq !== this.sideLoadSeq) return;

    const sideFs = first.sampleRate;
    const sideATracks: CutTrackInput[] = [
      { L: first.L, R: first.R, title: cleanTitle(items[0].name) },
    ];
    const sideAItems: VinylSideItem[] = [items[0]];
    let sideASec = SIDE_OVERHEAD_SEC + first.L.length / sideFs;
    this.pendingCoverArt = first.coverArt;
    this.sideTitles.A = `${folderName} — Side A`;
    this.sideTrackCounts.A = 1;

    // Clone Track 1 for immediate playback cut while keeping original intact for full-side merge
    this.dispatchCut(
      [{ L: new Float32Array(first.L), R: new Float32Array(first.R), title: sideATracks[0].title }],
      sideFs,
      `${folderName} — Side A`,
      true,
      false,
      false
    );

    // 2. Decode Tracks 2..N in background while Track 1 plays; overflow remaining tracks to Side B
    for (let i = 1; i < items.length; i++) {
      if (mySideSeq !== this.sideLoadSeq) return;
      this.onSideProgress?.(`Background Side A: decoding ${i + 1}/${items.length}...`);
      await new Promise((resolve) => setTimeout(resolve, 18));
      if (mySideSeq !== this.sideLoadSeq) return;
      try {
        const bytes = await items[i].read();
        if (mySideSeq !== this.sideLoadSeq) return;
        const dec = await this.decodeRawInput(bytes);
        if (mySideSeq !== this.sideLoadSeq) return;
        const trackDur = dec.L.length / dec.sampleRate;
        if (sideASec + TRACK_GAP_SEC + trackDur <= EFFECTIVE_MAX_SIDE_SEC) {
          const L = dec.sampleRate === sideFs ? dec.L : resampleLinear(dec.L, dec.sampleRate, sideFs);
          const R = dec.sampleRate === sideFs ? dec.R : resampleLinear(dec.R, dec.sampleRate, sideFs);
          sideATracks.push({ L, R, title: cleanTitle(items[i].name) });
          sideAItems.push(items[i]);
          sideASec += TRACK_GAP_SEC + trackDur;
        } else {
          // Disc ran out of space: assign overflow tracks to Side B
          const overflowItems = items.slice(i);
          this.cachedFirstSideB = {
            L: dec.L,
            R: dec.R,
            sampleRate: dec.sampleRate,
            title: cleanTitle(items[i].name),
            coverArt: dec.coverArt || first.coverArt,
          };
          this.sideSources.B = {
            folderName,
            title: `${folderName} — Side B`,
            items: overflowItems,
            coverArt: dec.coverArt || first.coverArt,
          };
          this.hasSideB = true;
          this.sideTrackCounts.B = overflowItems.length;
          this.sideTitles.B = `${folderName} — Side B`;
          break;
        }
      } catch (err) {
        console.warn(`Skipped unreadable track ${items[i].name}:`, err);
      }
    }

    if (mySideSeq !== this.sideLoadSeq) return;

    this.sideSources.A = {
      folderName,
      title: `${folderName} — Side A`,
      items: sideAItems,
      coverArt: first.coverArt,
    };
    this.currentSideItemsA = sideAItems;
    this.sideTrackCounts.A = sideAItems.length;
    this.emitSidesState();

    if (sideATracks.length <= 1) {
      this.onSideProgress?.('');
      return;
    }

    // 3. Cut full Side A seamlessly in Lathe Worker
    this.onSideProgress?.(`Cutting Full Side A (${sideATracks.length} tracks)...`);
    this.dispatchCut(sideATracks, sideFs, `${folderName} — Side A`, true, true, false);
  }

  public getSidePreview(side: DiscSide): { title: string; coverArt: CoverArtData | null } {
    const src = this.sideSources[side];
    return {
      title: src?.title || this.sideTitles[side] || `Side ${side}`,
      coverArt: src?.coverArt ?? this.pendingCoverArt,
    };
  }

  public setFlippingComplete(): void {
    if (!this.isFlipping) return;
    this.isFlipping = false;
    this.emitSidesState();
  }

  public async flipToSide(targetSide: DiscSide): Promise<void> {
    if (!this.hasSideB || targetSide === this.activeSide) return;
    const src = this.sideSources[targetSide];
    if (!src) return;

    await this.ensureResumed();
    if (!this.ctx) throw new Error('AudioContext not initialized');

    const mySideSeq = ++this.sideLoadSeq;
    this.activeSide = targetSide;
    this.isFlipping = true;
    this.emitSidesState();

    const cleanTitle = (name: string) => name.replace(/\.[^.]+$/, '');

    // Case A: Single long file split across Side A and Side B
    if (src.preSlicedTracks && src.preSlicedTracks.length > 0) {
      this.pendingCoverArt = src.coverArt;
      const cloned = src.preSlicedTracks.map((t) => ({
        L: new Float32Array(t.L),
        R: t.R ? new Float32Array(t.R) : new Float32Array(t.L),
        title: t.title,
      }));
      this.onSideProgress?.(`Flipping to Side ${targetSide}...`);
      this.dispatchCut(cloned, this.sampleRate, src.title, true, false, true);
      return;
    }

    // Case B: Folder / multi-file side
    if (src.items.length === 0) return;

    let firstL: Float32Array;
    let firstR: Float32Array;
    let sideFs: number;
    let firstTitle: string;
    let firstCover: CoverArtData | null;

    if (targetSide === 'B' && this.cachedFirstSideB) {
      firstL = new Float32Array(this.cachedFirstSideB.L);
      firstR = new Float32Array(this.cachedFirstSideB.R);
      sideFs = this.cachedFirstSideB.sampleRate;
      firstTitle = this.cachedFirstSideB.title;
      firstCover = this.cachedFirstSideB.coverArt;
    } else {
      this.onSideProgress?.(`Flipping to Side ${targetSide}: decoding Track 1...`);
      const bytes0 = await src.items[0].read();
      if (mySideSeq !== this.sideLoadSeq) return;
      const dec0 = await this.decodeRawInput(bytes0);
      if (mySideSeq !== this.sideLoadSeq) return;
      firstL = dec0.L;
      firstR = dec0.R;
      sideFs = dec0.sampleRate;
      firstTitle = cleanTitle(src.items[0].name);
      firstCover = dec0.coverArt || src.coverArt;
    }

    this.pendingCoverArt = firstCover || src.coverArt;
    const tracks: CutTrackInput[] = [{ L: firstL, R: firstR, title: firstTitle }];
    let sideSec = SIDE_OVERHEAD_SEC + firstL.length / sideFs;

    // Immediately cut Track 1 of target side (clone so original stays valid for full-side merge)
    this.dispatchCut(
      [{ L: new Float32Array(firstL), R: new Float32Array(firstR), title: firstTitle }],
      sideFs,
      src.title,
      true,
      false,
      true
    );

    if (src.items.length <= 1) return;

    // Decode Tracks 2..M in background while Track 1 plays
    for (let i = 1; i < src.items.length; i++) {
      if (mySideSeq !== this.sideLoadSeq) return;
      this.onSideProgress?.(`Background Side ${targetSide}: decoding ${i + 1}/${src.items.length}...`);
      await new Promise((resolve) => setTimeout(resolve, 18));
      if (mySideSeq !== this.sideLoadSeq) return;
      try {
        const bytes = await src.items[i].read();
        if (mySideSeq !== this.sideLoadSeq) return;
        const dec = await this.decodeRawInput(bytes);
        if (mySideSeq !== this.sideLoadSeq) return;
        const dur = dec.L.length / dec.sampleRate;
        if (sideSec + TRACK_GAP_SEC + dur <= EFFECTIVE_MAX_SIDE_SEC) {
          const L = dec.sampleRate === sideFs ? dec.L : resampleLinear(dec.L, dec.sampleRate, sideFs);
          const R = dec.sampleRate === sideFs ? dec.R : resampleLinear(dec.R, dec.sampleRate, sideFs);
          tracks.push({ L, R, title: cleanTitle(src.items[i].name) });
          sideSec += TRACK_GAP_SEC + dur;
        } else {
          break;
        }
      } catch (err) {
        console.warn(`Skipped unreadable track on Side ${targetSide}:`, err);
      }
    }

    if (mySideSeq !== this.sideLoadSeq || tracks.length <= 1) {
      this.onSideProgress?.('');
      return;
    }

    this.onSideProgress?.(`Cutting Full Side ${targetSide} (${tracks.length} tracks)...`);
    this.dispatchCut(tracks, sideFs, src.title, true, true, false);
  }

  private dispatchCut(
    tracks: CutTrackInput[],
    sampleRate: number,
    albumTitle: string | undefined,
    isUserTrack: boolean,
    seamless: boolean,
    flip = false
  ): void {
    this.cutSeq++;
    this.cutIsUserTrack = isUserTrack;
    if (!seamless && !flip) {
      this.onLatheProgress?.({
        pct: 5,
        stage: 'Starting mastering lathe',
        title: albumTitle || tracks[0]?.title || '',
      });
    }
    const transfers: ArrayBuffer[] = [];
    for (const t of tracks) {
      transfers.push(t.L.buffer as ArrayBuffer);
      if (t.R && t.R.buffer !== t.L.buffer) transfers.push(t.R.buffer as ArrayBuffer);
    }
    this.latheWorker.postMessage(
      {
        id: this.cutSeq,
        tracks,
        sampleRate,
        albumTitle,
        seamless,
        flip,
        maxSideSec: EFFECTIVE_MAX_SIDE_SEC,
      },
      transfers
    );
  }

  private sendRecordToWorklet(rec: RecordCutData, seamless = false): void {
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
    this.worklet.port.postMessage(
      { t: seamless ? 'recordSeamless' : 'record', rec: payload, seq: this.recSeq },
      transfers
    );
  }

  private post(msg: Record<string, unknown>): void {
    this.worklet?.port.postMessage(msg);
  }

  // Deck controls
  public setPower(on: boolean): void { this.post({ t: 'power', on }); }
  public setMotor(on: boolean): void {
    this.motorExpected = !!on;
    this.post({ t: 'motor', on });
  }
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
  public setVisStreamEnabled(on: boolean): void { this.post({ t: 'visStream', on }); }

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
