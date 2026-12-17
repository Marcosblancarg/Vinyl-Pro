import { DiscSide } from '../types/vinyl.ts';

// Generates a 512x512 center record label texture for the WebGL2 vinyl shader.
export function createLabelCanvas(
  title: string,
  rpm: number,
  durationSec: number,
  coverImage?: ImageBitmap | null,
  side: DiscSide = 'A',
  showSideBadge = false
): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  if (coverImage) {
    // Draw embedded album cover cropped proportionally (cover-fit) inside the circular vinyl label
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 254, 0, Math.PI * 2);
    ctx.clip();

    const scale = Math.max(size / coverImage.width, size / coverImage.height);
    const dw = coverImage.width * scale;
    const dh = coverImage.height * scale;
    ctx.drawImage(coverImage, cx - dw * 0.5, cy - dh * 0.5, dw, dh);

    // Subtle printed-paper edge vignette for authentic vinyl center label integration
    const vig = ctx.createRadialGradient(cx, cy, 120, cx, cy, 256);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0.0)');
    vig.addColorStop(0.75, 'rgba(0, 0, 0, 0.14)');
    vig.addColorStop(1, 'rgba(5, 7, 10, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, size, size);

    // Thin outer label rim ring
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 240, 0, Math.PI * 2);
    ctx.stroke();

    if (showSideBadge) {
      const pw = 114;
      const ph = 32;
      const px = cx - pw / 2;
      const py = 404 - ph / 2;
      const r = 16;
      ctx.fillStyle = 'rgba(14, 10, 7, 0.82)';
      ctx.beginPath();
      ctx.moveTo(px + r, py);
      ctx.arcTo(px + pw, py, px + pw, py + ph, r);
      ctx.arcTo(px + pw, py + ph, px, py + ph, r);
      ctx.arcTo(px, py + ph, px, py, r);
      ctx.arcTo(px, py, px + pw, py, r);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = side === 'B' ? '#f59e0b' : '#e69d45';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = side === 'B' ? '#ffd080' : '#f3e5cf';
      ctx.font = '700 16px "Consolas", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`SIDE ${side}`, cx, 405);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
  } else {
    const accent = side === 'B' ? '#f59e0b' : '#00d2ff';
    // Deep satin black/charcoal vinyl label base with side-coded accent rings
    const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, 256);
    bg.addColorStop(0, '#1e222a');
    bg.addColorStop(0.55, '#13161c');
    bg.addColorStop(1, '#0b0d12');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 232, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 218, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('VINYL-PRO v1.2', cx, 108);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.font = '600 13px "Consolas", monospace';
    ctx.fillText('MASTER LACQUER // DIRECT DRIVE 45°/45°', cx, 132);

    ctx.fillStyle = '#f3f6fc';
    ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
    const clean = (title || 'UNTITLED MASTER').toUpperCase();
    const maxWidth = 340;
    if (ctx.measureText(clean).width <= maxWidth) {
      ctx.fillText(clean, cx, 184);
    } else {
      const words = clean.split(/\s+/);
      let line1 = '';
      let line2 = '';
      for (const w of words) {
        if (ctx.measureText(line1 + ' ' + w).width < maxWidth && line2 === '') {
          line1 = line1 ? `${line1} ${w}` : w;
        } else {
          line2 = line2 ? `${line2} ${w}` : w;
        }
      }
      ctx.font = '700 21px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(line1.slice(0, 26), cx, 174);
      ctx.fillText(line2.slice(0, 26), cx, 202);
    }

    const mins = Math.floor(durationSec / 60);
    const secs = Math.floor(durationSec % 60);
    const durStr = `${mins}:${secs.toString().padStart(2, '0')}`;
    const rpmLabel = Math.abs(rpm - 33.333) < 0.5 ? '33⅓ RPM' : `${Math.round(rpm)} RPM`;

    ctx.fillStyle = side === 'B' ? '#f59e0b' : '#9aa7b8';
    ctx.font = '600 16px "Consolas", monospace';
    ctx.fillText(`SIDE ${side}  •  ${rpmLabel}  •  ${durStr}`, cx, 356);

    ctx.fillStyle = side === 'B' ? 'rgba(245, 158, 11, 0.78)' : 'rgba(0, 210, 255, 0.72)';
    ctx.font = '600 12px "Consolas", monospace';
    ctx.fillText('RIAA 3180 / 318 / 75 µs   •   STEREO', cx, 384);
  }

  // Inner embossed ring & spindle hole
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#07080b';
  ctx.beginPath();
  ctx.arc(cx, cy, 18, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}
