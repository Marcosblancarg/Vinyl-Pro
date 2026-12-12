import { SQ2 } from '../dsp/constants.ts';
import { MicroscopeSnapshot } from '../types/vinyl.ts';

export class GrooveScope {
  private ctx: CanvasRenderingContext2D;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for GrooveScope');
    this.ctx = ctx;
  }

  public draw(snap: MicroscopeSnapshot | undefined): void {
    const canvas = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(100, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(80, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#07090d';
    ctx.fillRect(0, 0, w, h);

    if (!snap) {
      ctx.fillStyle = '#6b7280';
      ctx.font = `${11 * dpr}px Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('Enable Groove Scope & lower tonearm to inspect stylus tracking', w / 2, h / 2);
      return;
    }

    const cx = w * 0.5;
    const cy = h * 0.62;
    const scale = (h * 0.65) / 80e-6; // 80 um vertical span

    const toX = (m: number) => cx + m * scale;
    const toY = (m: number) => cy - m * scale;

    const W = snap.grooveW;
    const din = snap.din * SQ2;
    const dout = snap.dout * SQ2;

    // Groove cross-section V-profile (left = inner wall, right = outer wall)
    const landLeftX = -W - 22e-6;
    const leftTopX = -W + din;
    const rightTopX = W - dout;
    const landRightX = W + 22e-6;
    // Apex intersection of 45 deg walls
    const apexX = (din - dout) * 0.5;
    const apexY = -W + (din + dout) * 0.5;

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2 * dpr;
    ctx.fillStyle = 'rgba(18, 28, 42, 0.75)';
    ctx.beginPath();
    ctx.moveTo(toX(landLeftX), toY(0));
    ctx.lineTo(toX(leftTopX), toY(0));
    ctx.lineTo(toX(apexX), toY(apexY));
    ctx.lineTo(toX(rightTopX), toY(0));
    ctx.lineTo(toX(landRightX), toY(0));
    ctx.stroke();

    // Stylus sphere / tip cross-section
    const tipX = toX(snap.xg);
    const tipY = toY(snap.hc);
    const tipR = snap.seatR * scale;

    ctx.fillStyle = snap.mistracking ? 'rgba(255, 59, 78, 0.25)' : 'rgba(0, 210, 255, 0.22)';
    ctx.strokeStyle = snap.mistracking ? '#ff3b4e' : '#e2e8f0';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.arc(tipX, tipY, Math.max(4, tipR), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Contact force vectors on inner & outer walls
    if (snap.nIn > 0) {
      const fLen = Math.min(28 * dpr, Math.sqrt(snap.nIn) * 60 * dpr);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(tipX - tipR * 0.707, tipY + tipR * 0.707);
      ctx.lineTo(tipX - tipR * 0.707 + fLen * 0.707, tipY + tipR * 0.707 - fLen * 0.707);
      ctx.stroke();
    }
    if (snap.nOut > 0) {
      const fLen = Math.min(28 * dpr, Math.sqrt(snap.nOut) * 60 * dpr);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(tipX + tipR * 0.707, tipY + tipR * 0.707);
      ctx.lineTo(tipX + tipR * 0.707 - fLen * 0.707, tipY + tipR * 0.707 - fLen * 0.707);
      ctx.stroke();
    }

    // HUD readouts
    ctx.fillStyle = snap.mistracking ? '#ff3b4e' : '#94a3b8';
    ctx.font = `${10 * dpr}px Consolas, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `SCAN ${(snap.scanR * 1e6).toFixed(1)}µm | PINCH +${(snap.pinchLift * 1e6).toFixed(2)}µm`,
      8 * dpr,
      16 * dpr
    );
    ctx.fillText(
      `NIN ${(snap.nIn * 1000).toFixed(1)}mN  NOUT ${(snap.nOut * 1000).toFixed(1)}mN`,
      8 * dpr,
      30 * dpr
    );
    if (snap.mistracking) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ff3b4e';
      ctx.fillText('MISTRACKING!', w - 8 * dpr, 16 * dpr);
    }
  }
}
