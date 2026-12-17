import { TelemetryData } from '../types/vinyl.ts';

export class SideVUMeter {
  public el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private readoutEl: HTMLDivElement;

  private smoothL = 0;
  private smoothR = 0;
  private holdL = 0;
  private holdR = 0;
  private holdDecayL = 0;
  private holdDecayR = 0;

  constructor() {
    this.el = document.createElement('aside');
    this.el.className = 'side-vu-panel';

    const title = document.createElement('div');
    title.className = 'side-vu-title';
    title.textContent = 'STEREO VU';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'side-vu-canvas';
    this.ctx = this.canvas.getContext('2d')!;

    this.readoutEl = document.createElement('div');
    this.readoutEl.className = 'side-vu-readout';
    this.readoutEl.innerHTML = 'L -∞<br/>R -∞';

    this.el.appendChild(title);
    this.el.appendChild(this.canvas);
    this.el.appendChild(this.readoutEl);
  }

  private toNormDb(lin: number): number {
    if (lin < 1e-5) return 0;
    const db = 20 * Math.log10(lin);
    // Map -48 dB .. +3 dB -> 0 .. 1
    return Math.max(0, Math.min(1, (db + 48) / 51));
  }

  private formatDb(lin: number): string {
    if (lin < 1e-4) return '-∞';
    const db = 20 * Math.log10(lin);
    return `${db >= 0 ? '+' : ''}${db.toFixed(1)}`;
  }

  public updateTelemetry(tel: TelemetryData): void {
    const targetL = this.toNormDb(tel.peakL);
    const targetR = this.toNormDb(tel.peakR);

    this.smoothL = targetL > this.smoothL ? targetL : this.smoothL * 0.86 + targetL * 0.14;
    this.smoothR = targetR > this.smoothR ? targetR : this.smoothR * 0.86 + targetR * 0.14;

    if (targetL >= this.holdL) {
      this.holdL = targetL;
      this.holdDecayL = 22;
    } else if (this.holdDecayL > 0) {
      this.holdDecayL--;
    } else {
      this.holdL = Math.max(0, this.holdL - 0.015);
    }

    if (targetR >= this.holdR) {
      this.holdR = targetR;
      this.holdDecayR = 22;
    } else if (this.holdDecayR > 0) {
      this.holdDecayR--;
    } else {
      this.holdR = Math.max(0, this.holdR - 0.015);
    }

    this.readoutEl.innerHTML = `L ${this.formatDb(tel.peakL)}<br/>R ${this.formatDb(tel.peakR)}`;
  }

  public draw(): void {
    const canvas = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const horizontal = canvas.clientWidth > canvas.clientHeight * 1.4;
    const w = horizontal
      ? Math.max(120, Math.floor(canvas.clientWidth * dpr))
      : Math.max(40, Math.floor(canvas.clientWidth * dpr));
    const h = horizontal
      ? Math.max(24, Math.floor(canvas.clientHeight * dpr))
      : Math.max(120, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    if (horizontal) {
      const padLeft = 18 * dpr;
      const padRight = 8 * dpr;
      const availW = Math.max(40, w - padLeft - padRight);
      const segments = 26;
      const segStep = availW / segments;
      const segW = Math.max(2, segStep - 2 * dpr);
      const barH = Math.max(5, Math.floor((h - 10 * dpr) * 0.5));
      const yL = 3 * dpr;
      const yR = h - barH - 3 * dpr;

      const drawHorizBar = (y: number, level: number, hold: number) => {
        const litCount = Math.round(level * segments);
        const holdIdx = Math.min(segments - 1, Math.floor(hold * segments));
        for (let i = 0; i < segments; i++) {
          const x = padLeft + i * segStep;
          const frac = (i + 1) / segments;
          let onColor = '#22c55e';
          let offColor = 'rgba(34, 197, 94, 0.12)';
          if (frac > 0.88) {
            onColor = '#ff3b4e';
            offColor = 'rgba(255, 59, 78, 0.15)';
          } else if (frac > 0.72) {
            onColor = '#e69d45';
            offColor = 'rgba(230, 157, 69, 0.14)';
          }
          const isLit = i < litCount || (hold > 0.02 && i === holdIdx);
          ctx.fillStyle = isLit ? onColor : offColor;
          ctx.fillRect(x, y, segW, barH);
        }
      };

      ctx.fillStyle = '#a89989';
      ctx.font = `700 ${8.5 * dpr}px Consolas, monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('L', 3 * dpr, yL + barH * 0.5);
      ctx.fillText('R', 3 * dpr, yR + barH * 0.5);

      drawHorizBar(yL, this.smoothL, this.holdL);
      drawHorizBar(yR, this.smoothR, this.holdR);
      return;
    }

    const padTop = 12 * dpr;
    const padBot = 18 * dpr;
    const availH = Math.max(40, h - padTop - padBot);
    const segments = 26;
    const segStep = availH / segments;
    const segH = Math.max(2, segStep - 2 * dpr);

    const barW = 14 * dpr;
    const xL = w * 0.25 - barW * 0.5;
    const xR = w * 0.75 - barW * 0.5;

    const drawBar = (x: number, level: number, hold: number) => {
      const litCount = Math.round(level * segments);
      const holdIdx = Math.min(segments - 1, Math.floor(hold * segments));
      for (let i = 0; i < segments; i++) {
        const y = padTop + availH - (i + 1) * segStep;
        const frac = (i + 1) / segments;
        let onColor = '#22c55e';
        let offColor = 'rgba(34, 197, 94, 0.11)';
        if (frac > 0.88) {
          onColor = '#ff3b4e';
          offColor = 'rgba(255, 59, 78, 0.14)';
        } else if (frac > 0.72) {
          onColor = '#e69d45';
          offColor = 'rgba(230, 157, 69, 0.13)';
        }
        const isLit = i < litCount || (hold > 0.02 && i === holdIdx);
        ctx.fillStyle = isLit ? onColor : offColor;
        ctx.fillRect(x, y, barW, segH);
      }
    };

    drawBar(xL, this.smoothL, this.holdL);
    drawBar(xR, this.smoothR, this.holdR);

    // Center dB scale ticks
    const marks = [
      { label: '+3', norm: 1.0 },
      { label: '0', norm: 48 / 51 },
      { label: '-6', norm: 42 / 51 },
      { label: '-12', norm: 36 / 51 },
      { label: '-24', norm: 24 / 51 },
      { label: '-48', norm: 0.02 },
    ];
    ctx.fillStyle = 'rgba(243, 236, 228, 0.45)';
    ctx.font = `${8 * dpr}px Consolas, monospace`;
    ctx.textAlign = 'center';
    for (const m of marks) {
      const y = padTop + availH * (1 - m.norm) + 3 * dpr;
      ctx.fillText(m.label, w * 0.5, y);
    }

    // Channel letters at bottom
    ctx.fillStyle = '#a89989';
    ctx.font = `700 ${9 * dpr}px Consolas, monospace`;
    ctx.fillText('L', xL + barW * 0.5, h - 4 * dpr);
    ctx.fillText('R', xR + barW * 0.5, h - 4 * dpr);
  }
}
