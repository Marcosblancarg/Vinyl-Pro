import { CARTRIDGES } from '../dsp/cartridges.ts';
import { GROOVE_3D_FRAG, GROOVE_3D_VERT } from '../render/groove-3d-shader.ts';
import { CartridgeId, TelemetryData } from '../types/vinyl.ts';

export type Groove3DSizePreset = 'S' | 'M' | 'L';
export type Groove3DColorMode = 'STUDIO' | 'SEM';

const SIZE_PRESETS: Record<Groove3DSizePreset, { w: number; h: number }> = {
  S: { w: 380, h: 260 },
  M: { w: 520, h: 360 },
  L: { w: 740, h: 510 },
};

const DEFAULT_YAW = -0.18;
const DEFAULT_PITCH = 0.44;
const DEFAULT_DIST = 2.18;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Groove 3D shader error';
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

export class GrooveScope3D {
  public el: HTMLDivElement;
  public isOpen = false;

  private canvasWrap: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private waveTex: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private hudLeft!: HTMLSpanElement;
  private hudRight!: HTMLSpanElement;
  private modeBtn!: HTMLButtonElement;
  private sizeBtns: Record<Groove3DSizePreset, HTMLButtonElement>;

  private cartridgeId: CartridgeId = 'concorde_dj';
  private colorMode: Groove3DColorMode = 'STUDIO';
  private dustLevel = 0;

  private ringL = new Float32Array(256);
  private ringR = new Float32Array(256);
  private waveTexData = new Uint8Array(256 * 4);
  private waveDirty = true;

  private writeHead = 0;
  private targetScrollPhase = 0;
  private renderScrollPhase = 0;
  private agcEnv = 0.35;
  private lpL = 0;
  private lpR = 0;
  private lastDrawMs = 0;

  private lastTel: TelemetryData | null = null;
  private smoothLat = 0;
  private smoothVert = 0;
  private smoothCueLift = 1;
  private smoothMistrack = 0;

  private camYaw = DEFAULT_YAW;
  private camPitch = DEFAULT_PITCH;
  private camDist = DEFAULT_DIST;

  private panelW = SIZE_PRESETS.M.w;
  private panelH = SIZE_PRESETS.M.h;

  constructor(private onClose: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'vis-panel groove-3d-panel';
    this.el.style.width = `${this.panelW}px`;

    const head = document.createElement('div');
    head.className = 'vis-panel-head';
    head.innerHTML = `<span>3D MICROSCOPIC GROOVE</span>`;

    const actions = document.createElement('div');
    actions.className = 'vis-panel-actions';

    this.modeBtn = document.createElement('button');
    this.modeBtn.className = 'vis-mini-btn active';
    this.modeBtn.textContent = 'STUDIO';
    this.modeBtn.title = 'Toggle Studio Glossy Vinyl & Cartridge Color vs SEM Monochrome';
    this.modeBtn.addEventListener('click', () => {
      this.colorMode = this.colorMode === 'STUDIO' ? 'SEM' : 'STUDIO';
      this.modeBtn.textContent = this.colorMode;
      this.modeBtn.classList.toggle('active', this.colorMode === 'STUDIO');
    });
    actions.appendChild(this.modeBtn);

    this.sizeBtns = {} as Record<Groove3DSizePreset, HTMLButtonElement>;
    (['S', 'M', 'L'] as Groove3DSizePreset[]).forEach((preset) => {
      const btn = document.createElement('button');
      btn.className = `vis-mini-btn${preset === 'M' ? ' active' : ''}`;
      btn.textContent = preset;
      btn.title = `Resize 3D Groove Scope (${preset})`;
      btn.addEventListener('click', () => this.setSizePreset(preset));
      this.sizeBtns[preset] = btn;
      actions.appendChild(btn);
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'vis-mini-btn';
    closeBtn.textContent = 'HIDE';
    closeBtn.addEventListener('click', () => {
      this.toggle(false);
      this.onClose();
    });
    actions.appendChild(closeBtn);
    head.appendChild(actions);

    this.canvasWrap = document.createElement('div');
    this.canvasWrap.className = 'vis-canvas-wrap';
    this.canvasWrap.style.height = `${this.panelH}px`;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vis-canvas';
    this.canvas.title = 'Drag to orbit 3D view • Scroll to zoom • Double-click to reset camera';
    this.canvasWrap.appendChild(this.canvas);

    const hudBar = document.createElement('div');
    hudBar.className = 'vis-hud-bar';
    this.hudLeft = document.createElement('span');
    this.hudRight = document.createElement('span');
    this.hudRight.style.color = '#e69d45';
    hudBar.appendChild(this.hudLeft);
    hudBar.appendChild(this.hudRight);
    this.canvasWrap.appendChild(hudBar);

    const cornerGrip = document.createElement('div');
    cornerGrip.className = 'vis-resize-handle';
    cornerGrip.title = 'Drag to resize 3D Groove Scope';
    const rightGrip = document.createElement('div');
    rightGrip.className = 'vis-resize-right';
    const topGrip = document.createElement('div');
    topGrip.className = 'vis-resize-top';

    this.el.appendChild(head);
    this.el.appendChild(this.canvasWrap);
    this.el.appendChild(cornerGrip);
    this.el.appendChild(rightGrip);
    this.el.appendChild(topGrip);

    this.seedInitialGroove();
    this.initWebGL2();
    this.bindCameraEvents();
    this.bindResizeGrip(cornerGrip, true, true);
    this.bindResizeGrip(rightGrip, true, false);
    this.bindResizeGrip(topGrip, false, true);
  }

  private seedInitialGroove(): void {
    for (let i = 0; i < 256; i++) {
      const t = (i / 256) * Math.PI * 2;
      this.ringL[i] = 0.42 * Math.sin(t * 3) + 0.18 * Math.sin(t * 7 + 0.6);
      this.ringR[i] = 0.38 * Math.sin(t * 3 + 0.55) + 0.16 * Math.cos(t * 8 - 0.3);
    }
    this.waveDirty = true;
  }

  private initWebGL2(): void {
    const gl = this.canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, GROOVE_3D_VERT);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, GROOVE_3D_FRAG);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Groove 3D program link error');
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

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.waveTex = tex;

    const names = [
      'u_res',
      'u_waveTex',
      'u_scrollPhase',
      'u_tipLat',
      'u_tipVert',
      'u_cueLift',
      'u_mistrack',
      'u_tipStyle',
      'u_cartColor',
      'u_colorMode',
      'u_dust',
      'u_camYaw',
      'u_camPitch',
      'u_camDist',
      'u_time',
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(prog, n);
    }
  }

  private bindCameraEvents(): void {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    this.canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      dragging = true;
      lastX = ev.clientX;
      lastY = ev.clientY;
      this.canvas.style.cursor = 'grabbing';
      this.canvas.setPointerCapture(ev.pointerId);
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      this.camYaw = Math.max(-1.45, Math.min(1.45, this.camYaw - dx * 0.0085));
      this.camPitch = Math.max(0.16, Math.min(1.28, this.camPitch + dy * 0.007));
    });

    const stop = (ev: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      this.canvas.style.cursor = 'grab';
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        this.canvas.releasePointerCapture(ev.pointerId);
      }
    };
    this.canvas.addEventListener('pointerup', stop);
    this.canvas.addEventListener('pointercancel', stop);

    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        this.camDist = Math.max(1.30, Math.min(4.20, this.camDist + ev.deltaY * 0.0016));
      },
      { passive: false }
    );

    this.canvas.addEventListener('dblclick', () => {
      this.camYaw = DEFAULT_YAW;
      this.camPitch = DEFAULT_PITCH;
      this.camDist = DEFAULT_DIST;
    });
  }

  private bindResizeGrip(grip: HTMLElement, resizeX: boolean, resizeY: boolean): void {
    let active = false;
    let startX = 0;
    let startY = 0;
    let startW = 0;
    let startH = 0;

    grip.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      active = true;
      startX = ev.clientX;
      startY = ev.clientY;
      startW = this.el.getBoundingClientRect().width;
      startH = this.canvasWrap.getBoundingClientRect().height;
      grip.setPointerCapture(ev.pointerId);
    });

    grip.addEventListener('pointermove', (ev) => {
      if (!active) return;
      if (resizeX) {
        const maxW = Math.max(380, Math.min(window.innerWidth - 36, 1120));
        this.panelW = Math.max(300, Math.min(maxW, Math.round(startW + (ev.clientX - startX))));
        this.el.style.width = `${this.panelW}px`;
      }
      if (resizeY) {
        const maxH = Math.max(240, Math.min(window.innerHeight - 108, 760));
        this.panelH = Math.max(200, Math.min(maxH, Math.round(startH - (ev.clientY - startY))));
        this.canvasWrap.style.height = `${this.panelH}px`;
      }
      (Object.keys(this.sizeBtns) as Groove3DSizePreset[]).forEach((k) => {
        this.sizeBtns[k].classList.remove('active');
      });
    });

    const release = (ev: PointerEvent) => {
      if (!active) return;
      active = false;
      if (grip.hasPointerCapture(ev.pointerId)) {
        grip.releasePointerCapture(ev.pointerId);
      }
    };
    grip.addEventListener('pointerup', release);
    grip.addEventListener('pointercancel', release);
  }

  public setSizePreset(preset: Groove3DSizePreset): void {
    const dims = SIZE_PRESETS[preset];
    const maxW = Math.max(340, window.innerWidth - 36);
    const maxH = Math.max(220, window.innerHeight - 108);
    this.panelW = Math.min(dims.w, maxW);
    this.panelH = Math.min(dims.h, maxH);
    this.el.style.width = `${this.panelW}px`;
    this.canvasWrap.style.height = `${this.panelH}px`;
    (Object.keys(this.sizeBtns) as Groove3DSizePreset[]).forEach((k) => {
      this.sizeBtns[k].classList.toggle('active', k === preset);
    });
  }

  public setCartridge(id: CartridgeId): void {
    this.cartridgeId = id;
  }

  public setDustLevel(level: number): void {
    this.dustLevel = Math.max(0, level);
  }

  public toggle(force?: boolean): void {
    this.isOpen = force !== undefined ? force : !this.isOpen;
    this.el.classList.toggle('open', this.isOpen);
  }

  public updateTelemetry(tel: TelemetryData): void {
    this.lastTel = tel;
    if (!this.isOpen) return;

    if (tel.waveL && tel.waveR && tel.waveL.length > 0 && Math.abs(tel.vg) > 0.015) {
      const n = tel.waveL.length;
      let blockPeak = 0;
      for (let i = 0; i < n; i++) {
        const a = Math.max(Math.abs(tel.waveL[i]), Math.abs(tel.waveR[i]));
        if (a > blockPeak) blockPeak = a;
      }
      if (blockPeak > this.agcEnv) {
        this.agcEnv += 0.15 * (blockPeak - this.agcEnv);
      } else {
        this.agcEnv += 0.015 * (blockPeak - this.agcEnv);
      }
      const gain = Math.max(1.0, Math.min(2.4, 0.50 / Math.max(0.14, this.agcEnv)));

      const speedRatio = Math.min(2.4, Math.abs(tel.vg) / 0.42);
      const dir = tel.vg >= 0 ? 1 : -1;
      const steps = Math.max(1, Math.min(10, Math.round(5 * speedRatio)));

      for (let s = 0; s < steps; s++) {
        const i0 = Math.floor((s / steps) * n);
        const i1 = Math.max(i0 + 1, Math.floor(((s + 1) / steps) * n));
        let sumL = 0;
        let sumR = 0;
        let pkL = 0;
        let pkR = 0;
        const count = Math.max(1, i1 - i0);
        for (let i = i0; i < i1 && i < n; i++) {
          const vl = tel.waveL[i];
          const vr = tel.waveR[i];
          sumL += vl;
          sumR += vr;
          if (Math.abs(vl) > Math.abs(pkL)) pkL = vl;
          if (Math.abs(vr) > Math.abs(pkR)) pkR = vr;
        }
        const rawL = (sumL / count) * 0.65 + pkL * 0.35;
        const rawR = (sumR / count) * 0.65 + pkR * 0.35;
        this.lpL += 0.42 * (rawL - this.lpL);
        this.lpR += 0.42 * (rawR - this.lpR);
        this.writeHead = (this.writeHead + dir + 256) & 255;
        this.ringL[this.writeHead] = Math.tanh(this.lpL * gain * 1.35);
        this.ringR[this.writeHead] = Math.tanh(this.lpR * gain * 1.35);
      }
      this.targetScrollPhase = this.writeHead / 256;
      this.waveDirty = true;
    }
  }

  private uploadWaveTex(): void {
    const gl = this.gl;
    if (!gl || !this.waveTex) return;
    for (let i = 0; i < 256; i++) {
      const l = Math.max(0, Math.min(255, Math.round((this.ringL[i] * 0.5 + 0.5) * 255)));
      const r = Math.max(0, Math.min(255, Math.round((this.ringR[i] * 0.5 + 0.5) * 255)));
      const o = i * 4;
      this.waveTexData[o] = l;
      this.waveTexData[o + 1] = r;
      this.waveTexData[o + 2] = 128;
      this.waveTexData[o + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.waveTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      256,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.waveTexData
    );
    this.waveDirty = false;
  }

  private cartridgeTipStyle(id: CartridgeId): number {
    if (id === 'at_vm95e') return 1;
    if (id === 'at_vmn95sh') return 2;
    if (id === 'worn_stylus') return 3;
    return 0;
  }

  public draw(): void {
    if (!this.isOpen) return;
    const gl = this.gl;
    const canvas = this.canvas;
    if (!gl || !this.prog || !this.vao) return;

    const maxDpr = this.panelW > 600 ? 1.5 : 1.75;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.max(240, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(160, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    if (this.waveDirty) {
      this.uploadWaveTex();
    }

    const nowMs = performance.now();
    const dt = this.lastDrawMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - this.lastDrawMs) * 0.001)) : 0.016;
    this.lastDrawMs = nowMs;

    // Frame-rate-independent circular interpolation toward targetScrollPhase for silky glide
    let deltaPhase = this.targetScrollPhase - this.renderScrollPhase;
    if (deltaPhase > 0.5) deltaPhase -= 1;
    if (deltaPhase < -0.5) deltaPhase += 1;
    const alpha = 1 - Math.exp(-dt * 12);
    this.renderScrollPhase = ((this.renderScrollPhase + deltaPhase * alpha) % 1 + 1) % 1;

    const tel = this.lastTel;
    const curL = this.ringL[this.writeHead] || 0;
    const curR = this.ringR[this.writeHead] || 0;
    const targetLat = Math.max(-1, Math.min(1, curL - curR));
    const targetVert = Math.max(-1, Math.min(1, (curL + curR) * 0.5));
    const targetLift = tel ? Math.max(0, Math.min(1, tel.zb / 0.0045)) : 1;
    const targetMistrack = tel ? Math.min(1, tel.loss * 6.0) : 0;

    this.smoothLat += (targetLat - this.smoothLat) * 0.35;
    this.smoothVert += (targetVert - this.smoothVert) * 0.35;
    this.smoothCueLift += (targetLift - this.smoothCueLift) * 0.22;
    this.smoothMistrack += (targetMistrack - this.smoothMistrack) * 0.30;

    const cart = CARTRIDGES[this.cartridgeId] || CARTRIDGES.concorde_dj;
    const [cr, cg, cb] = hexToRgb(cart.color);

    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.waveTex);
    gl.uniform1i(this.uniforms.u_waveTex, 0);

    gl.uniform2f(this.uniforms.u_res, w, h);
    gl.uniform1f(this.uniforms.u_scrollPhase, this.renderScrollPhase);
    gl.uniform1f(this.uniforms.u_tipLat, this.smoothLat);
    gl.uniform1f(this.uniforms.u_tipVert, this.smoothVert);
    gl.uniform1f(this.uniforms.u_cueLift, this.smoothCueLift);
    gl.uniform1f(this.uniforms.u_mistrack, this.smoothMistrack);
    gl.uniform1i(this.uniforms.u_tipStyle, this.cartridgeTipStyle(this.cartridgeId));
    gl.uniform3f(this.uniforms.u_cartColor, cr, cg, cb);
    gl.uniform1i(this.uniforms.u_colorMode, this.colorMode === 'STUDIO' ? 0 : 1);
    gl.uniform1f(this.uniforms.u_dust, this.dustLevel);
    gl.uniform1f(this.uniforms.u_camYaw, this.camYaw);
    gl.uniform1f(this.uniforms.u_camPitch, this.camPitch);
    gl.uniform1f(this.uniforms.u_camDist, this.camDist);
    gl.uniform1f(this.uniforms.u_time, nowMs * 0.001);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const vgText = tel ? Math.abs(tel.vg).toFixed(2) : '0.00';
    this.hudLeft.textContent = `${cart.shortName} • ${(cart.scan * 1e6).toFixed(1)}µm • v=${vgText} m/s • Drag Orbit / Wheel Zoom`;
    if (tel?.cueUp) {
      this.hudRight.textContent = 'CUE LIFTED';
      this.hudRight.style.color = '#e69d45';
    } else if ((tel?.loss ?? 0) > 0.02) {
      this.hudRight.textContent = 'MISTRACKING';
      this.hudRight.style.color = '#ff4d5a';
    } else {
      this.hudRight.textContent = `${this.colorMode} • TRACKING 45°/45°`;
      this.hudRight.style.color = '#4ade80';
    }
  }
}
