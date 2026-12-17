import { RecordedTake } from '../audio/audio-controller.ts';
import { WavBitDepth, encodeWav, normalizeStereo, trimAudioSilence } from '../dsp/wav-encoder.ts';
import { TelemetryData } from '../types/vinyl.ts';

export interface RecorderUIHandlers {
  onLoadTrackClick: () => void;
  onLoadFolderClick: () => void;
  onDriveClick?: () => void;
  onStartRec: () => void;
  onStopRec: () => RecordedTake;
  onPureHiFiToggle: () => void;
  onBypassToggle: () => void;
  onGroove3DToggle: () => void;
  onOscToggle: () => void;
  onKnockClick: () => void;
  onLabToggle: () => void;
  getAudioContext: () => AudioContext | null;
}

export class RecorderUI {
  public topBar: HTMLElement;
  public modalBackdrop: HTMLDivElement;

  private trackPill!: HTMLDivElement;
  private sideProgressEl!: HTMLDivElement;
  private recBtn!: HTMLButtonElement;
  private recLed!: HTMLDivElement;
  private recTimerEl!: HTMLSpanElement;
  private pureHiFiBtn!: HTMLButtonElement;
  private bypassBtn!: HTMLButtonElement;
  private groove3DBtn!: HTMLButtonElement;
  private oscBtn!: HTMLButtonElement;
  private dspPill!: HTMLDivElement;

  private waveCanvas!: HTMLCanvasElement;
  private playBtn!: HTMLButtonElement;
  private bit24Btn!: HTMLButtonElement;
  private bit32Btn!: HTMLButtonElement;
  private trimCheck!: HTMLInputElement;
  private normCheck!: HTMLInputElement;
  private modalMetaEl!: HTMLSpanElement;
  private quickFolderBtn!: HTMLButtonElement;
  private quickSaveBtn!: HTMLButtonElement;
  private saveStatusEl!: HTMLSpanElement;

  private isRecording = false;
  private recStartTime = 0;
  private timerRaf = 0;
  private lastTake: RecordedTake | null = null;
  private bitDepth: WavBitDepth = 24;
  private quickFolder: string | null = null;
  private previewSource: AudioBufferSourceNode | null = null;

  constructor(private handlers: RecorderUIHandlers) {
    this.topBar = document.createElement('header');
    this.topBar.className = 'top-bar';
    this.modalBackdrop = document.createElement('div');
    this.modalBackdrop.className = 'modal-backdrop';
    this.buildTopBar();
    this.buildExportModal();
  }

  private buildTopBar(): void {
    const left = document.createElement('div');
    left.className = 'brand-group';
    left.innerHTML = `
      <div class="brand-logo">VINYL-PRO <span class="brand-badge">v1.2.0</span></div>
    `;
    this.trackPill = document.createElement('div');
    this.trackPill.className = 'track-pill';
    this.trackPill.textContent = 'Cutting Test Lacquer...';
    left.appendChild(this.trackPill);

    const loadBtn = document.createElement('button');
    loadBtn.className = 'hw-btn';
    loadBtn.textContent = 'LOAD TRACK';
    loadBtn.title = 'Load single audio file (WAV/FLAC/MP3/OGG)';
    loadBtn.addEventListener('click', () => this.handlers.onLoadTrackClick());
    left.appendChild(loadBtn);

    const loadFolderBtn = document.createElement('button');
    loadFolderBtn.className = 'hw-btn';
    loadFolderBtn.textContent = 'LOAD FOLDER';
    loadFolderBtn.title = 'Load folder as full Vinyl Side (plays Track 1 while cutting rest in background)';
    loadFolderBtn.addEventListener('click', () => this.handlers.onLoadFolderClick());
    left.appendChild(loadFolderBtn);

    if (!window.rp8000API && this.handlers.onDriveClick) {
      const driveBtn = document.createElement('button');
      driveBtn.className = 'hw-btn active-amber';
      driveBtn.textContent = 'CLOUD CRATE';
      driveBtn.title = 'Browse cloud audio crate (Web edition)';
      driveBtn.addEventListener('click', () => this.handlers.onDriveClick?.());
      left.appendChild(driveBtn);
    }

    this.sideProgressEl = document.createElement('div');
    this.sideProgressEl.className = 'side-progress-pill';
    left.appendChild(this.sideProgressEl);

    const center = document.createElement('div');
    center.className = 'recorder-strip';

    this.recBtn = document.createElement('button');
    this.recBtn.className = 'hw-btn';
    this.recBtn.textContent = 'REC [R]';
    this.recBtn.addEventListener('click', () => this.toggleRecording());

    this.recLed = document.createElement('div');
    this.recLed.className = 'rec-led';

    this.recTimerEl = document.createElement('span');
    this.recTimerEl.className = 'rec-timer';
    this.recTimerEl.textContent = '00:00.00';

    center.appendChild(this.recBtn);
    center.appendChild(this.recLed);
    center.appendChild(this.recTimerEl);

    const right = document.createElement('div');
    right.className = 'top-actions';

    this.pureHiFiBtn = document.createElement('button');
    this.pureHiFiBtn.className = 'hw-btn active-green';
    this.pureHiFiBtn.textContent = 'HI-FI PURE: ON';
    this.pureHiFiBtn.title = 'Disable 100% of clicks, cracks, hiss, hum, and rumble for pure Hi-Fi audio';
    this.pureHiFiBtn.addEventListener('click', () => this.handlers.onPureHiFiToggle());

    this.bypassBtn = document.createElement('button');
    this.bypassBtn.className = 'hw-btn';
    this.bypassBtn.textContent = 'A/B: VINYL';
    this.bypassBtn.addEventListener('click', () => this.handlers.onBypassToggle());

    this.groove3DBtn = document.createElement('button');
    this.groove3DBtn.className = 'hw-btn';
    this.groove3DBtn.textContent = '3D GROOVE';
    this.groove3DBtn.title = 'Toggle 3D Microscopic Groove Scope';
    this.groove3DBtn.addEventListener('click', () => this.handlers.onGroove3DToggle());

    this.oscBtn = document.createElement('button');
    this.oscBtn.className = 'hw-btn';
    this.oscBtn.textContent = 'OSC';
    this.oscBtn.title = 'Toggle Stereo Oscilloscope (L/R & X-Y)';
    this.oscBtn.addEventListener('click', () => this.handlers.onOscToggle());

    const knockBtn = document.createElement('button');
    knockBtn.className = 'hw-btn';
    knockBtn.textContent = 'KNOCK [K]';
    knockBtn.addEventListener('click', () => this.handlers.onKnockClick());

    const labBtn = document.createElement('button');
    labBtn.className = 'hw-btn active-cyan';
    labBtn.textContent = 'LAB [TAB]';
    labBtn.addEventListener('click', () => this.handlers.onLabToggle());

    this.dspPill = document.createElement('div');
    this.dspPill.className = 'dsp-pill';
    this.dspPill.textContent = 'DSP --%';

    right.appendChild(this.pureHiFiBtn);
    right.appendChild(this.bypassBtn);
    right.appendChild(this.groove3DBtn);
    right.appendChild(this.oscBtn);
    right.appendChild(knockBtn);
    right.appendChild(labBtn);
    right.appendChild(this.dspPill);

    this.topBar.appendChild(left);
    this.topBar.appendChild(center);
    this.topBar.appendChild(right);
  }

  private buildExportModal(): void {
    const modal = document.createElement('div');
    modal.className = 'export-modal';

    const titleRow = document.createElement('h3');
    titleRow.innerHTML = `<span>CAPTURED VINYL SAMPLE</span>`;
    this.modalMetaEl = document.createElement('span');
    this.modalMetaEl.style.fontFamily = 'var(--font-mono)';
    this.modalMetaEl.style.fontSize = '12px';
    this.modalMetaEl.style.color = 'var(--accent-cyan)';
    titleRow.appendChild(this.modalMetaEl);
    modal.appendChild(titleRow);

    this.waveCanvas = document.createElement('canvas');
    this.waveCanvas.className = 'waveform-canvas';
    modal.appendChild(this.waveCanvas);

    const playRow = document.createElement('div');
    playRow.style.display = 'flex';
    playRow.style.gap = '8px';
    playRow.style.alignItems = 'center';

    this.playBtn = document.createElement('button');
    this.playBtn.className = 'hw-btn active-cyan';
    this.playBtn.textContent = 'PREVIEW PLAY';
    this.playBtn.addEventListener('click', () => this.togglePreview());

    this.bit24Btn = document.createElement('button');
    this.bit24Btn.className = 'hw-btn active-cyan';
    this.bit24Btn.textContent = 'WAV 24-BIT PCM';
    this.bit24Btn.addEventListener('click', () => this.setBitDepth(24));

    this.bit32Btn = document.createElement('button');
    this.bit32Btn.className = 'hw-btn';
    this.bit32Btn.textContent = 'WAV 32-BIT FLOAT';
    this.bit32Btn.addEventListener('click', () => this.setBitDepth(32));

    playRow.appendChild(this.playBtn);
    playRow.appendChild(this.bit24Btn);
    playRow.appendChild(this.bit32Btn);
    modal.appendChild(playRow);

    const opts = document.createElement('div');
    opts.className = 'export-options';
    opts.innerHTML = `
      <label class="check-row"><input type="checkbox" id="opt-trim" checked /> Trim start/end silence</label>
      <label class="check-row"><input type="checkbox" id="opt-norm" checked /> Normalize (-0.5 dB)</label>
    `;
    this.trimCheck = opts.querySelector('#opt-trim')!;
    this.normCheck = opts.querySelector('#opt-norm')!;
    this.trimCheck.addEventListener('change', () => this.drawWaveform());
    this.normCheck.addEventListener('change', () => this.drawWaveform());
    modal.appendChild(opts);

    this.saveStatusEl = document.createElement('span');
    this.saveStatusEl.style.fontFamily = 'var(--font-mono)';
    this.saveStatusEl.style.fontSize = '11px';
    this.saveStatusEl.style.color = 'var(--text-dim)';
    modal.appendChild(this.saveStatusEl);

    const footer = document.createElement('div');
    footer.className = 'modal-footer';

    const leftBtns = document.createElement('div');
    leftBtns.style.display = 'flex';
    leftBtns.style.gap = '6px';

    this.quickFolderBtn = document.createElement('button');
    this.quickFolderBtn.className = 'hw-btn';
    this.quickFolderBtn.textContent = 'SET FOLDER';
    this.quickFolderBtn.addEventListener('click', async () => {
      if (window.rp8000API) {
        const f = await window.rp8000API.pickFolder();
        if (f) {
          this.quickFolder = f;
          this.quickSaveBtn.disabled = false;
          this.saveStatusEl.textContent = `Quick-Save folder: ${f}`;
        }
      }
    });

    this.quickSaveBtn = document.createElement('button');
    this.quickSaveBtn.className = 'hw-btn';
    this.quickSaveBtn.textContent = 'QUICK SAVE';
    this.quickSaveBtn.disabled = true;
    this.quickSaveBtn.addEventListener('click', () => this.saveToQuickFolder());

    if (window.rp8000API) {
      leftBtns.appendChild(this.quickFolderBtn);
      leftBtns.appendChild(this.quickSaveBtn);
    }

    const rightBtns = document.createElement('div');
    rightBtns.style.display = 'flex';
    rightBtns.style.gap = '8px';

    const closeBtn = document.createElement('button');
    closeBtn.className = 'hw-btn';
    closeBtn.textContent = 'DISCARD';
    closeBtn.addEventListener('click', () => this.closeModal());

    const saveBtn = document.createElement('button');
    saveBtn.className = 'hw-btn active-cyan';
    saveBtn.textContent = 'SAVE WAV...';
    saveBtn.addEventListener('click', () => this.saveWithDialog());

    rightBtns.appendChild(closeBtn);
    rightBtns.appendChild(saveBtn);
    footer.appendChild(leftBtns);
    footer.appendChild(rightBtns);
    modal.appendChild(footer);

    this.modalBackdrop.appendChild(modal);
  }

  public toggleRecording(): void {
    if (!this.isRecording) {
      this.isRecording = true;
      this.recStartTime = performance.now();
      this.recBtn.classList.add('active-red');
      this.recBtn.textContent = 'STOP REC [R]';
      this.recLed.classList.add('recording');
      this.handlers.onStartRec();
      this.updateTimerLoop();
    } else {
      this.isRecording = false;
      cancelAnimationFrame(this.timerRaf);
      this.recBtn.classList.remove('active-red');
      this.recBtn.textContent = 'REC [R]';
      this.recLed.classList.remove('recording');
      const take = this.handlers.onStopRec();
      if (take.L.length > 0) {
        this.openModal(take);
      }
    }
  }

  private updateTimerLoop(): void {
    if (!this.isRecording) return;
    const elapsed = (performance.now() - this.recStartTime) / 1000;
    const mins = Math.floor(elapsed / 60);
    const secs = Math.floor(elapsed % 60);
    const ms = Math.floor((elapsed % 1) * 100);
    this.recTimerEl.textContent = `${mins.toString().padStart(2, '0')}:${secs
      .toString()
      .padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
    this.timerRaf = requestAnimationFrame(() => this.updateTimerLoop());
  }

  private getProcessedBuffers(): { L: Float32Array; R: Float32Array } | null {
    if (!this.lastTake) return null;
    let L: Float32Array = this.lastTake.L;
    let R: Float32Array = this.lastTake.R;
    if (this.trimCheck.checked) {
      const t = trimAudioSilence(L, R, this.lastTake.sampleRate);
      L = t.L;
      R = t.R;
    }
    if (this.normCheck.checked) {
      const n = normalizeStereo(L, R, -0.5);
      L = n.L;
      R = n.R;
    }
    return { L, R };
  }

  private openModal(take: RecordedTake): void {
    this.lastTake = take;
    this.saveStatusEl.textContent = '';
    this.modalBackdrop.classList.add('open');
    this.drawWaveform();
  }

  private closeModal(): void {
    this.stopPreview();
    this.modalBackdrop.classList.remove('open');
  }

  private setBitDepth(bits: WavBitDepth): void {
    this.bitDepth = bits;
    this.bit24Btn.classList.toggle('active-cyan', bits === 24);
    this.bit32Btn.classList.toggle('active-cyan', bits === 32);
  }

  private drawWaveform(): void {
    const proc = this.getProcessedBuffers();
    if (!proc || !this.lastTake) return;
    const dur = proc.L.length / this.lastTake.sampleRate;
    this.modalMetaEl.textContent = `${dur.toFixed(2)}s • ${this.lastTake.sampleRate} Hz`;

    const canvas = this.waveCanvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(60, Math.floor(canvas.clientHeight * dpr));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const step = Math.max(1, Math.floor(proc.L.length / w));
    ctx.fillStyle = '#00d2ff';
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x * proc.L.length) / w);
      let minV = 0;
      let maxV = 0;
      for (let k = 0; k < step && i0 + k < proc.L.length; k++) {
        const s = 0.5 * (proc.L[i0 + k] + proc.R[i0 + k]);
        if (s < minV) minV = s;
        if (s > maxV) maxV = s;
      }
      const yTop = h * 0.5 - maxV * (h * 0.45);
      const yBot = h * 0.5 - minV * (h * 0.45);
      ctx.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
    }
  }

  private togglePreview(): void {
    if (this.previewSource) {
      this.stopPreview();
      return;
    }
    const ctx = this.handlers.getAudioContext();
    const proc = this.getProcessedBuffers();
    if (!ctx || !proc || !this.lastTake) return;

    const buf = ctx.createBuffer(2, proc.L.length, this.lastTake.sampleRate);
    buf.copyToChannel(new Float32Array(proc.L), 0);
    buf.copyToChannel(new Float32Array(proc.R), 1);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (this.previewSource === src) {
        this.previewSource = null;
        this.playBtn.textContent = 'PREVIEW PLAY';
      }
    };
    this.previewSource = src;
    this.playBtn.textContent = 'STOP PREVIEW';
    src.start(0);
  }

  private stopPreview(): void {
    if (this.previewSource) {
      try {
        this.previewSource.stop();
      } catch {}
      this.previewSource = null;
      this.playBtn.textContent = 'PREVIEW PLAY';
    }
  }

  private buildWavBytes(): Uint8Array | null {
    if (!this.lastTake) return null;
    return encodeWav(this.lastTake.L, this.lastTake.R, this.lastTake.sampleRate, {
      bitDepth: this.bitDepth,
      trimSilence: this.trimCheck.checked,
      normalize: this.normCheck.checked,
    });
  }

  private defaultSampleName(): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return `Vinyl-Pro-sample-${stamp}-${this.bitDepth}bit.wav`;
  }

  private async saveWithDialog(): Promise<void> {
    const bytes = this.buildWavBytes();
    if (!bytes) return;
    const name = this.defaultSampleName();
    if (window.rp8000API) {
      const res = await window.rp8000API.saveWavFile(name, bytes);
      if (!res.canceled && res.filePath) {
        this.saveStatusEl.textContent = `Saved: ${res.filePath}`;
      }
    } else {
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      this.saveStatusEl.textContent = `Downloaded: ${name}`;
    }
  }

  private async saveToQuickFolder(): Promise<void> {
    if (!window.rp8000API || !this.quickFolder) return;
    const bytes = this.buildWavBytes();
    if (!bytes) return;
    const res = await window.rp8000API.saveWavToFolder(this.quickFolder, this.defaultSampleName(), bytes);
    this.saveStatusEl.textContent = `Quick-saved: ${res.filePath}`;
  }

  public setTrackTitle(title: string): void {
    this.trackPill.textContent = title;
  }

  public setBypassVisual(on: boolean): void {
    this.bypassBtn.textContent = on ? 'A/B: DIGITAL' : 'A/B: VINYL';
    this.bypassBtn.classList.toggle('active-amber', on);
  }

  public setPureHiFiVisual(on: boolean): void {
    this.pureHiFiBtn.textContent = on ? 'HI-FI PURE: ON' : 'HI-FI PURE: OFF';
    this.pureHiFiBtn.classList.toggle('active-green', on);
  }

  public setGroove3DVisual(on: boolean): void {
    this.groove3DBtn.classList.toggle('active-amber', on);
  }

  public setOscVisual(on: boolean): void {
    this.oscBtn.classList.toggle('active-cyan', on);
  }

  public setSideProgress(msg: string): void {
    this.sideProgressEl.textContent = msg;
    this.sideProgressEl.classList.toggle('visible', !!msg);
  }

  public updateTelemetry(tel: TelemetryData): void {
    this.dspPill.textContent = `DSP ${(tel.load * 100).toFixed(1)}%`;
  }
}
