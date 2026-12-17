import {
  ALPHA_MIN,
  ALPHA_REST,
  ARM_BETA,
  ARM_LE,
  PIVOT_X,
  PIVOT_Y,
  R_DISC,
  R_LEADIN,
  R_LOCK,
  stylusXY,
} from '../dsp/constants.ts';
import { CARTRIDGES } from '../dsp/cartridges.ts';
import { CoverArtData } from '../dsp/cover-art.ts';
import { CartridgeId, DiscSide, RecordCutData, ScratchMark, TelemetryData } from '../types/vinyl.ts';
import { createLabelCanvas } from './label-canvas.ts';
import { FRAG_SHADER, VERT_SHADER } from './shaders.ts';

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Shader error';
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export interface DeckInteractionCallbacks {
  onVinylGrab: (on: boolean) => void;
  onVinylMove: (dTheta: number) => void;
  onRimGrab: (on: boolean) => void;
  onRimMove: (dTheta: number) => void;
  onArmGrab: (on: boolean, alpha: number) => void;
  onArmCueRadius?: (r: number) => void;
}

export class DeckRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private visTex: WebGLTexture;
  private labelTex: WebGLTexture;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private platterCenterWorld: [number, number] = [-0.024, 0.0];
  private viewScale = 1500;
  private hasRecord = false;
  private rProgStart = R_LEADIN;
  private rProgEnd = R_LOCK;
  private needleLight = 1.0;
  private cartridgeId: CartridgeId = 'concorde_dj';
  private scratches: ScratchMark[] = [];
  private scratchSev = 0.45;
  private ecc: [number, number] = [0.00012, 0];

  private dragMode: 'none' | 'vinyl' | 'rim' | 'arm' = 'none';
  private armHover = false;
  private prevPointerAngle = 0;
  private labelSeq = 0;

  private flipActive = false;
  private flipStartMs = 0;
  private flipDurationMs = 1150;
  private flipDir: 1 | -1 = 1;
  private flipSwapped = false;
  private flipOnMidpoint: (() => void) | null = null;
  private flipOnComplete: (() => void) | null = null;

  private lastTel: TelemetryData = {
    thp: 0,
    wp: 0,
    thPlatter: 0,
    wPlatter: 0,
    al: ALPHA_REST,
    zb: 0.005,
    ze: 0,
    xi: 0,
    cueUp: true,
    motor: false,
    power: true,
    reverse: false,
    hand: false,
    auto: 0,
    theta: 0,
    r: 0.172,
    err: 0,
    vg: 0,
    hc: 0.005,
    xg: 0,
    nIn: 0,
    nOut: 0,
    loss: 0,
    peakL: 0,
    peakR: 0,
    rmsL: 0,
    rmsR: 0,
    load: 0,
    recSeq: 0,
    effectiveRpm: 0,
    effectivePitchPct: 0,
    inProgram: false,
    inLockedGroove: false,
  };

  constructor(canvas: HTMLCanvasElement, private callbacks: DeckInteractionCallbacks) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not supported in this environment');
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link failed');
    }
    this.prog = prog;

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.vao = vao;

    const names = [
      'u_res', 'u_platterCenter', 'u_viewScale', 'u_discAngle', 'u_platterAngle',
      'u_ecc', 'u_power', 'u_motor', 'u_reverse', 'u_needleLight', 'u_strobePhase',
      'u_rProgStart', 'u_rProgEnd', 'u_hasRecord', 'u_flipProgress', 'u_flipDir',
      'u_pivot', 'u_armAlpha', 'u_armZb', 'u_armLe', 'u_armBeta', 'u_armHover',
      'u_cartColor', 'u_isConcorde', 'u_scratchCount', 'u_scratches', 'u_scratchSev',
      'u_visTex', 'u_labelTex',
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(prog, n);
    }

    this.visTex = this.createEmptyTexture(new Uint8Array([20, 20, 20, 20]), 2, 2, gl.R8, gl.RED);
    const defaultLabel = createLabelCanvas('VINYL-PRO', 33.333, 28);
    this.labelTex = this.createCanvasTexture(defaultLabel);

    this.bindPointerEvents();
  }

  private createEmptyTexture(
    data: Uint8Array,
    w: number,
    h: number,
    internalFormat: number,
    format: number
  ): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private createCanvasTexture(canvas: HTMLCanvasElement): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
  }

  public setRecord(
    rec: RecordCutData,
    rpm: number,
    coverArt?: CoverArtData | null,
    side: DiscSide = 'A',
    showSideBadge = false
  ): void {
    const gl = this.gl;
    this.hasRecord = true;
    this.rProgStart = rec.rTab[0] ?? R_LEADIN;
    this.rProgEnd = rec.rTab[rec.rTab.length - 1] ?? R_LOCK;

    gl.bindTexture(gl.TEXTURE_2D, this.visTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      rec.vis.cols,
      rec.vis.rows,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      rec.vis.data
    );

    this.setLabelPreview(rec.title, rpm, rec.durationSec, coverArt ?? null, side, showSideBadge);
  }

  public setLabelPreview(
    title: string,
    rpm: number,
    durationSec: number,
    coverArt: CoverArtData | null,
    side: DiscSide = 'A',
    showSideBadge = false
  ): void {
    const gl = this.gl;
    const seq = ++this.labelSeq;
    const uploadLabel = (canvas: HTMLCanvasElement) => {
      gl.bindTexture(gl.TEXTURE_2D, this.labelTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
    };

    uploadLabel(createLabelCanvas(title, rpm, durationSec, null, side, showSideBadge));

    if (coverArt && coverArt.data.length > 0 && typeof createImageBitmap === 'function') {
      const blob = new Blob([coverArt.data as unknown as BlobPart], { type: coverArt.mime || 'image/jpeg' });
      createImageBitmap(blob)
        .then((bitmap) => {
          try {
            if (seq === this.labelSeq) {
              uploadLabel(createLabelCanvas(title, rpm, durationSec, bitmap, side, showSideBadge));
            }
          } finally {
            bitmap.close();
          }
        })
        .catch(() => {
          // Keep standard label if embedded image cannot be decoded
        });
    }
  }

  public startFlipAnimation(
    dir: 1 | -1,
    onMidpoint: () => void,
    onComplete: () => void,
    durationMs = 1150
  ): void {
    this.flipActive = true;
    this.flipStartMs = -1;
    this.flipDurationMs = Math.max(400, durationMs);
    this.flipDir = dir;
    this.flipSwapped = false;
    this.flipOnMidpoint = onMidpoint;
    this.flipOnComplete = onComplete;
  }

  public hasPassedFlipMidpoint(): boolean {
    return this.flipActive && this.flipSwapped;
  }

  public isFlipping(): boolean {
    return this.flipActive;
  }

  public updateRecordVisuals(rec: RecordCutData): void {
    const gl = this.gl;
    this.hasRecord = true;
    this.rProgStart = rec.rTab[0] ?? R_LEADIN;
    this.rProgEnd = rec.rTab[rec.rTab.length - 1] ?? R_LOCK;
    gl.bindTexture(gl.TEXTURE_2D, this.visTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      rec.vis.cols,
      rec.vis.rows,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      rec.vis.data
    );
  }

  public setCartridge(id: CartridgeId): void {
    this.cartridgeId = id;
  }

  public setNeedleLight(on: boolean): void {
    this.needleLight = on ? 1.0 : 0.0;
  }

  public setScratches(scratches: ScratchMark[], severity: number): void {
    this.scratches = scratches;
    this.scratchSev = severity;
  }

  public setOffCenterMm(mm: number): void {
    this.ecc = [mm * 1e-3, 0];
  }

  public updateTelemetry(tel: TelemetryData): void {
    this.lastTel = tel;
  }

  private screenToWorld(clientX: number, clientY: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = (clientX - rect.left) * dpr;
    const py = (clientY - rect.top) * dpr;
    const glY = this.canvas.height - py;
    const cx = this.canvas.width * 0.5 + this.platterCenterWorld[0] * this.viewScale;
    const cy = this.canvas.height * 0.5 + this.platterCenterWorld[1] * this.viewScale;
    return [(px - cx) / this.viewScale, (glY - cy) / this.viewScale];
  }

  private distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const lenSq = bax * bax + bay * bay;
    const h = lenSq > 0 ? Math.max(0, Math.min(1, (pax * bax + pay * bay) / lenSq)) : 0;
    return Math.hypot(pax - bax * h, pay - bay * h);
  }

  private pointerToArmAlpha(wx: number, wy: number): number {
    const midAlpha = 0.5 * (ALPHA_MIN + ALPHA_REST);
    const raw = Math.atan2(wy - PIVOT_Y, wx - PIVOT_X);
    const d = Math.atan2(Math.sin(raw - midAlpha), Math.cos(raw - midAlpha));
    return Math.max(ALPHA_MIN, Math.min(ALPHA_REST, midAlpha + d));
  }

  private isOverTonearm(wx: number, wy: number): boolean {
    const [sx, sy] = stylusXY(this.lastTel.al);
    if (Math.hypot(wx - sx, wy - sy) < 0.048) return true;
    const dArm = this.distToSegment(wx, wy, PIVOT_X, PIVOT_Y, sx, sy);
    return dArm < 0.022;
  }

  private bindPointerEvents(): void {
    const angleDiff = (a: number, b: number) => {
      let d = a - b;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return d;
    };

    this.canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || this.flipActive) return;
      const [wx, wy] = this.screenToWorld(ev.clientX, ev.clientY);
      const rPlatter = Math.hypot(wx, wy);

      if (this.isOverTonearm(wx, wy)) {
        this.dragMode = 'arm';
        this.armHover = true;
        this.canvas.setPointerCapture(ev.pointerId);
        this.callbacks.onArmGrab(true, this.pointerToArmAlpha(wx, wy));
      } else if (rPlatter >= R_DISC - 0.002 && rPlatter <= 0.168) {
        this.dragMode = 'rim';
        this.prevPointerAngle = Math.atan2(wy, wx);
        this.canvas.setPointerCapture(ev.pointerId);
        this.callbacks.onRimGrab(true);
      } else if (rPlatter < R_DISC - 0.002) {
        this.dragMode = 'vinyl';
        this.prevPointerAngle = Math.atan2(wy, wx);
        this.canvas.setPointerCapture(ev.pointerId);
        this.callbacks.onVinylGrab(true);
      }
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (this.dragMode === 'none') {
        const [wx, wy] = this.screenToWorld(ev.clientX, ev.clientY);
        const r = Math.hypot(wx, wy);
        this.armHover = this.isOverTonearm(wx, wy);
        if (this.armHover || r < 0.168) {
          this.canvas.style.cursor = 'grab';
        } else {
          this.canvas.style.cursor = 'default';
        }
        return;
      }

      this.canvas.style.cursor = 'grabbing';
      const [wx, wy] = this.screenToWorld(ev.clientX, ev.clientY);
      if (this.dragMode === 'arm') {
        this.armHover = true;
        this.callbacks.onArmGrab(true, this.pointerToArmAlpha(wx, wy));
      } else if (this.dragMode === 'vinyl') {
        const ang = Math.atan2(wy, wx);
        // Clockwise spin (+thp) corresponds to decreasing standard atan2 angle
        const dTheta = -angleDiff(ang, this.prevPointerAngle);
        this.prevPointerAngle = ang;
        this.callbacks.onVinylMove(dTheta);
      } else if (this.dragMode === 'rim') {
        const ang = Math.atan2(wy, wx);
        const dTheta = -angleDiff(ang, this.prevPointerAngle);
        this.prevPointerAngle = ang;
        this.callbacks.onRimMove(dTheta);
      }
    });

    const release = (ev: PointerEvent) => {
      if (this.dragMode === 'none') return;
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        this.canvas.releasePointerCapture(ev.pointerId);
      }
      if (this.dragMode === 'arm') {
        const [wx, wy] = this.screenToWorld(ev.clientX, ev.clientY);
        this.callbacks.onArmGrab(false, this.pointerToArmAlpha(wx, wy));
      } else if (this.dragMode === 'vinyl') {
        this.callbacks.onVinylGrab(false);
      } else if (this.dragMode === 'rim') {
        this.callbacks.onRimGrab(false);
      }
      this.dragMode = 'none';
      this.canvas.style.cursor = 'default';
    };

    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
    this.canvas.addEventListener('pointerleave', () => {
      if (this.dragMode === 'none') this.armHover = false;
    });

    // Double-click anywhere on the vinyl grooves to auto-cue the needle to that radius
    this.canvas.addEventListener('dblclick', (ev) => {
      if (this.flipActive) return;
      const [wx, wy] = this.screenToWorld(ev.clientX, ev.clientY);
      const r = Math.hypot(wx, wy);
      if (r >= 0.052 && r <= 0.149 && !this.isOverTonearm(wx, wy)) {
        this.callbacks.onArmCueRadius?.(r);
      }
    });
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.floor(rect.width * dpr));
    const h = Math.max(2, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const isPortraitCanvas = w / Math.max(1, h) < 1.25;
    this.viewScale = isPortraitCanvas
      ? Math.min(w / 0.415, h / 0.365)
      : Math.min(w / 0.44, h / 0.365);
    this.platterCenterWorld = isPortraitCanvas ? [-0.028, 0.0] : [-0.018, 0.0];
  }

  public render(nowMs: number): void {
    this.resize();
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);

    const t = this.lastTel;
    const cart = CARTRIDGES[this.cartridgeId] || CARTRIDGES.concorde_dj;
    const [cr, cg, cb] = hexToRgb(cart.color);

    gl.uniform2f(this.uniforms.u_res, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.u_platterCenter, this.platterCenterWorld[0], this.platterCenterWorld[1]);
    gl.uniform1f(this.uniforms.u_viewScale, this.viewScale);
    gl.uniform1f(this.uniforms.u_discAngle, t.thp);
    gl.uniform1f(this.uniforms.u_platterAngle, t.thPlatter);
    gl.uniform2f(this.uniforms.u_ecc, this.ecc[0], this.ecc[1]);
    gl.uniform1f(this.uniforms.u_power, t.power ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_motor, t.motor ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_reverse, t.reverse ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.u_needleLight, this.needleLight);
    gl.uniform1f(this.uniforms.u_strobePhase, (nowMs * 0.06) % 1.0);
    gl.uniform1f(this.uniforms.u_rProgStart, this.rProgStart);
    gl.uniform1f(this.uniforms.u_rProgEnd, this.rProgEnd);
    gl.uniform1f(this.uniforms.u_hasRecord, this.hasRecord ? 1.0 : 0.0);

    let flipProg = 0.0;
    if (this.flipActive) {
      if (this.flipStartMs < 0) {
        this.flipStartMs = nowMs;
      }
      const raw = (nowMs - this.flipStartMs) / this.flipDurationMs;
      if (raw >= 0.5 && !this.flipSwapped) {
        this.flipSwapped = true;
        this.flipOnMidpoint?.();
      }
      if (raw >= 1.0) {
        this.flipActive = false;
        flipProg = 0.0;
        const doneCb = this.flipOnComplete;
        this.flipOnMidpoint = null;
        this.flipOnComplete = null;
        doneCb?.();
      } else {
        flipProg = Math.max(0.0, raw);
      }
    }
    gl.uniform1f(this.uniforms.u_flipProgress, flipProg);
    gl.uniform1f(this.uniforms.u_flipDir, this.flipDir);

    gl.uniform2f(this.uniforms.u_pivot, PIVOT_X, PIVOT_Y);
    gl.uniform1f(this.uniforms.u_armAlpha, t.al);
    gl.uniform1f(this.uniforms.u_armZb, t.zb);
    gl.uniform1f(this.uniforms.u_armLe, ARM_LE);
    gl.uniform1f(this.uniforms.u_armBeta, ARM_BETA);
    gl.uniform1f(this.uniforms.u_armHover, this.armHover || this.dragMode === 'arm' ? 1.0 : 0.0);
    gl.uniform3f(this.uniforms.u_cartColor, cr, cg, cb);
    gl.uniform1f(this.uniforms.u_isConcorde, this.cartridgeId === 'concorde_dj' ? 1.0 : 0.0);

    const scCount = Math.min(16, this.scratches.length);
    const scArr = new Float32Array(16 * 4);
    for (let i = 0; i < scCount; i++) {
      const m = this.scratches[i];
      scArr[i * 4] = m.r0;
      scArr[i * 4 + 1] = m.r1;
      scArr[i * 4 + 2] = m.phi0;
      scArr[i * 4 + 3] = m.phi1;
    }
    gl.uniform1i(this.uniforms.u_scratchCount, scCount);
    gl.uniform4fv(this.uniforms.u_scratches, scArr);
    gl.uniform1f(this.uniforms.u_scratchSev, this.scratchSev);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.visTex);
    gl.uniform1i(this.uniforms.u_visTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.labelTex);
    gl.uniform1i(this.uniforms.u_labelTex, 1);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
