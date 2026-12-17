import { TelemetryData } from '../types/vinyl.ts';

export type OscMode = 'dual' | 'xy';

export class OscilloscopePanel {
  public el: HTMLDivElement;
  public isOpen = false;
  public mode: OscMode = 'dual';

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dualBtn: HTMLButtonElement;
  private xyBtn: HTMLButtonElement;
  private waveL = new Float32Array(256);
  private waveR = new Float32Array(256);
  private lastTel: TelemetryData | null = null;

  constructor(private onClose: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'vis-panel';

    const head = document.createElement('div');
    head.className = 'vis-panel-head';
    head.innerHTML = `<span>STEREO OSCILLOSCOPE</span>`;

    const actions = document.createElement('div');
    actions.className = 'vis-panel-actions';

    this.dualBtn = document.createElement('button');
    this.dualBtn.className = 'vis-mini-btn active';
    this.dualBtn.textContent = 'L/R';
    this.dualBtn.addEventListener('click', () => this.setMode('dual'));

    this.xyBtn = document.createElement('button');
    this.xyBtn.className = 'vis-mini-btn';
    this.xyBtn.textContent = 'X-Y';
    this.xyBtn.addEventListener('click', () => this.setMode('xy'));

    const closeBtn = document.createElement('button');
    closeBtn.className = 'vis-mini-btn';
    closeBtn.textContent = 'HIDE';
    closeBtn.addEventListener('click', () => {
      this.toggle(false);
      this.onClose();
    });

    actions.appendChild(this.dualBtn);
    actions.appendChild(this.xyBtn);
    actions.appendChild(closeBtn);
    head.appendChild(actions);

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vis-canvas';
    this.ctx = this.canvas.getContext('2d')!;

    this.el.appendChild(head);
    this.el.appendChild(this.canvas);
  }

  public setMode(mode: OscMode): void {
    this.mode = mode;
    this.dualBtn.classList.toggle('active', mode === 'dual');
    this.xyBtn.classList.toggle('active', mode === 'xy');
  }

  public toggle(force?: boolean): void {
    this.isOpen = force !== undefined ? force : !this.isOpen;
    this.el.classList.toggle('open', this.isOpen);
  }

  public updateTelemetry(tel: TelemetryData): void {
    this.lastTel = tel;
    if (this.isOpen && tel.waveL && tel.waveR) {
      this.waveL.set(tel.waveL);
      this.waveR.set(tel.waveR);
    }
  }

  public draw(): void {
    if (!this.isOpen) return;
    const canvas = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(120, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.fillStyle = '#070504';
    ctx.fillRect(0, 0, w, h);

    // Subtle analog scope graticule
    ctx.strokeStyle = 'rgba(235, 195, 145, 0.08)';
    ctx.lineWidth = 1 * dpr;
    for (let gx = 1; gx < 8; gx++) {
      const x = (w * gx) / 8;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let gy = 1; gy < 6; gy++) {
      const y = (h * gy) / 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(235, 195, 145, 0.18)';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.stroke();

    const n = this.waveL.length;

    if (this.mode === 'dual') {
      // Rising zero-crossing trigger in first half for rock-steady waveform stabilization
      let trig = 0;
      for (let i = 1; i < n / 2; i++) {
        if (this.waveL[i - 1] < 0 && this.waveL[i] >= 0) {
          trig = i;
          break;
        }
      }
      const span = n - trig;

      const drawTrace = (buf: Float32Array, color: string, offsetY: number, ampScale: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8 * dpr;
        ctx.beginPath();
        for (let k = 0; k < span; k++) {
          const x = (k / Math.max(1, span - 1)) * w;
          const y = offsetY - Math.max(-1, Math.min(1, buf[trig + k])) * ampScale;
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };

      drawTrace(this.waveL, '#38e2ff', h * 0.5, h * 0.42);
      drawTrace(this.waveR, '#e69d45', h * 0.5, h * 0.42);
    } else {
      // X-Y Stereo Vectorscope (45° rotated M/S Lissajous)
      const cx = w * 0.5;
      const cy = h * 0.5;
      const rad = Math.min(w, h) * 0.42;
      ctx.strokeStyle = '#38e2ff';
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const l = this.waveL[i];
        const r = this.waveR[i];
        const x = cx + (l - r) * 0.707 * rad;
        const y = cy - (l + r) * 0.707 * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Peak dB HUD
    const pk = this.lastTel ? Math.max(this.lastTel.peakL, this.lastTel.peakR) : 0;
    const pkDb = pk > 1e-4 ? `${(20 * Math.log10(pk)).toFixed(1)} dBFS` : '-∞ dBFS';
    ctx.fillStyle = '#a89989';
    ctx.font = `${9.5 * dpr}px Consolas, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(this.mode === 'dual' ? 'L (CYAN) / R (AMBER)' : 'STEREO PHASE X-Y', 8 * dpr, 14 * dpr);
    ctx.textAlign = 'right';
    ctx.fillText(`PK ${pkDb}`, w - 8 * dpr, 14 * dpr);
  }
}
