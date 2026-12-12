import { CARTRIDGE_LIST, CARTRIDGES } from '../dsp/cartridges.ts';
import { CONDITION_PRESETS, DEFAULT_SURFACE_CONDITION } from '../dsp/presets.ts';
import {
  CartridgeId,
  ConditionPresetId,
  PreampId,
  SurfaceCondition,
  TelemetryData,
} from '../types/vinyl.ts';
import { GrooveScope } from './groove-scope.ts';

export interface StudioDrawerHandlers {
  onCartridgeChange: (id: CartridgeId) => void;
  onVtfChange: (grams: number) => void;
  onAntiskateChange: (grams: number) => void;
  onCapacitanceChange: (pf: number) => void;
  onSurfaceChange: (cond: SurfaceCondition) => void;
  onAddScratch: () => void;
  onPreampChange: (id: PreampId) => void;
  onPreampDriveChange: (val: number) => void;
  onBypassABChange: (on: boolean) => void;
  onScopeToggle: (on: boolean) => void;
}

export class StudioDrawer {
  public el: HTMLElement;
  public isOpen = false;
  public scopeEnabled = false;
  public cond: SurfaceCondition = { ...DEFAULT_SURFACE_CONDITION };
  public currentCartridge: CartridgeId = 'concorde_dj';
  public currentPreamp: PreampId = 'clean_riaa';
  public bypassAB = false;

  private scope!: GrooveScope;
  private cartButtons = new Map<CartridgeId, HTMLButtonElement>();
  private preampButtons = new Map<PreampId, HTMLButtonElement>();
  private bypassBtn!: HTMLButtonElement;
  private scopeToggleBtn!: HTMLButtonElement;
  private scopeCanvas!: HTMLCanvasElement;

  private vtfInput!: HTMLInputElement;
  private vtfVal!: HTMLSpanElement;
  private asInput!: HTMLInputElement;
  private asVal!: HTMLSpanElement;
  private driveInput!: HTMLInputElement;
  private driveVal!: HTMLSpanElement;

  private sliderControls: {
    key: keyof SurfaceCondition;
    input: HTMLInputElement;
    valEl: HTMLSpanElement;
    fmt: (v: number) => string;
  }[] = [];

  private hum50Btn!: HTMLButtonElement;
  private hum60Btn!: HTMLButtonElement;
  private groundBtn!: HTMLButtonElement;
  private pureHiFiBtn!: HTMLButtonElement;
  private wearBody!: HTMLDivElement;

  constructor(private handlers: StudioDrawerHandlers) {
    this.el = document.createElement('aside');
    this.el.className = 'studio-drawer';
    this.build();
  }

  private build(): void {
    const header = document.createElement('div');
    header.className = 'drawer-header';
    header.innerHTML = `<h3>STUDIO & PHYSICS LAB</h3>`;
    const closeBtn = document.createElement('button');
    closeBtn.className = 'hw-btn';
    closeBtn.textContent = 'CLOSE [TAB]';
    closeBtn.addEventListener('click', () => this.toggle(false));
    header.appendChild(closeBtn);
    this.el.appendChild(header);

    const body = document.createElement('div');
    body.className = 'drawer-body';

    // 1. Cartridge & Tonearm
    const secCart = document.createElement('div');
    secCart.className = 'lab-section';
    secCart.innerHTML = `<h4>1. Cartridge & Tonearm (SME Mount)</h4>`;

    const cartList = document.createElement('div');
    cartList.className = 'cartridge-list';
    for (const c of CARTRIDGE_LIST) {
      const btn = document.createElement('button');
      btn.className = `cart-card${c.id === this.currentCartridge ? ' active' : ''}`;
      btn.innerHTML = `
        <div class="cart-swatch" style="background:${c.color}"></div>
        <div class="cart-info">
          <strong>${c.name}</strong>
          <span>${c.tipShape} • ${c.outputMv} mV • Ideal ${c.vtfIdeal.toFixed(1)}g</span>
        </div>
      `;
      btn.title = c.description;
      btn.addEventListener('click', () => {
        this.currentCartridge = c.id;
        this.cartButtons.forEach((b, id) => b.classList.toggle('active', id === c.id));
        this.handlers.onCartridgeChange(c.id);
        // Auto-sync recommended VTF & Anti-Skate to match cartridge spec (user can still override below!)
        this.setVtfAndAs(c.vtfIdeal, c.vtfIdeal);
      });
      this.cartButtons.set(c.id, btn);
      cartList.appendChild(btn);
    }
    secCart.appendChild(cartList);

    const addTonearmSlider = (
      label: string,
      min: number,
      max: number,
      step: number,
      init: number,
      fmt: (v: number) => string,
      onInput: (v: number) => void
    ) => {
      const row = document.createElement('div');
      row.className = 'slider-row';
      const head = document.createElement('div');
      head.className = 'slider-head';
      const l = document.createElement('span');
      l.textContent = label;
      const vEl = document.createElement('span');
      vEl.textContent = fmt(init);
      head.appendChild(l);
      head.appendChild(vEl);
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(init);
      inp.addEventListener('input', () => {
        const val = parseFloat(inp.value);
        vEl.textContent = fmt(val);
        onInput(val);
      });
      row.appendChild(head);
      row.appendChild(inp);
      secCart.appendChild(row);
      return { inp, vEl };
    };

    const vtfCtrl = addTonearmSlider('Tracking Force (VTF)', 0.5, 4.5, 0.05, 3.0, (v) => `${v.toFixed(2)} g`, (v) =>
      this.handlers.onVtfChange(v)
    );
    this.vtfInput = vtfCtrl.inp;
    this.vtfVal = vtfCtrl.vEl;

    const asCtrl = addTonearmSlider('Anti-Skate', 0, 4.0, 0.05, 3.0, (v) => v.toFixed(2), (v) =>
      this.handlers.onAntiskateChange(v)
    );
    this.asInput = asCtrl.inp;
    this.asVal = asCtrl.vEl;

    addTonearmSlider('Load Capacitance', 100, 500, 10, 200, (v) => `${Math.round(v)} pF`, (v) =>
      this.handlers.onCapacitanceChange(v)
    );

    body.appendChild(secCart);

    // 2. Real-Time Surface & Noise Engine
    const secSurf = document.createElement('div');
    secSurf.className = 'lab-section';
    const surfHeader = document.createElement('h4');
    surfHeader.innerHTML = `<span>2. Surface & Noise Engine</span>`;
    const btnGroup = document.createElement('div');
    btnGroup.style.display = 'flex';
    btnGroup.style.gap = '6px';

    this.pureHiFiBtn = document.createElement('button');
    this.pureHiFiBtn.className = 'hw-btn active-green';
    this.pureHiFiBtn.textContent = 'NO CLICKS: ON';
    this.pureHiFiBtn.addEventListener('click', () => {
      this.cond.pureHiFi = !this.cond.pureHiFi;
      this.syncSurfaceSliders();
      this.handlers.onSurfaceChange({ ...this.cond });
    });

    const addScratchBtn = document.createElement('button');
    addScratchBtn.className = 'hw-btn';
    addScratchBtn.textContent = '+ SCRATCH';
    addScratchBtn.addEventListener('click', () => {
      this.cond.pureHiFi = false;
      this.syncSurfaceSliders();
      this.handlers.onAddScratch();
    });

    btnGroup.appendChild(this.pureHiFiBtn);
    btnGroup.appendChild(addScratchBtn);
    surfHeader.appendChild(btnGroup);
    secSurf.appendChild(surfHeader);

    this.wearBody = document.createElement('div');
    this.wearBody.style.display = 'flex';
    this.wearBody.style.flexDirection = 'column';
    this.wearBody.style.gap = '10px';
    secSurf.appendChild(this.wearBody);

    const presetGrid = document.createElement('div');
    presetGrid.className = 'preset-grid';
    (Object.keys(CONDITION_PRESETS) as ConditionPresetId[]).forEach((pid) => {
      const p = CONDITION_PRESETS[pid];
      const b = document.createElement('button');
      b.className = 'hw-btn';
      b.textContent = p.label;
      b.title = p.subtitle;
      b.addEventListener('click', () => {
        Object.assign(this.cond, p.condition);
        this.syncSurfaceSliders();
        this.handlers.onSurfaceChange({ ...this.cond });
      });
      presetGrid.appendChild(b);
    });
    this.wearBody.appendChild(presetGrid);

    const surfaceSpecs: {
      key: keyof SurfaceCondition;
      label: string;
      min: number;
      max: number;
      step: number;
      fmt: (v: number) => string;
    }[] = [
      { key: 'surfaceHiss', label: 'Surface Hiss (Roughness)', min: 0, max: 3, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'dustCrackle', label: 'Dust & Crackle', min: 0, max: 3, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'scratchesCount', label: 'Radial Scratches (Count)', min: 0, max: 16, step: 1, fmt: (v) => `${Math.round(v)}` },
      { key: 'scratchesSeverity', label: 'Scratch Severity', min: 0, max: 2.5, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'warpMm', label: 'Disc Warp (Alabeo)', min: 0, max: 2.5, step: 0.05, fmt: (v) => `${v.toFixed(2)} mm` },
      { key: 'offCenterMm', label: 'Off-Center Hole (Wow)', min: 0, max: 1.5, step: 0.02, fmt: (v) => `${v.toFixed(2)} mm` },
      { key: 'grooveEcho', label: 'Groove Echo (Pre/Post)', min: 0, max: 2.5, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'motorRumble', label: 'Motor Bearing Rumble', min: 0, max: 3.0, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: 'mainsHumLevel', label: 'Mains Hum Level', min: 0, max: 2.0, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
    ];

    surfaceSpecs.forEach((sp) => {
      const row = document.createElement('div');
      row.className = 'slider-row';
      const head = document.createElement('div');
      head.className = 'slider-head';
      const lbl = document.createElement('span');
      lbl.textContent = sp.label;
      const valEl = document.createElement('span');
      const init = Number(this.cond[sp.key]);
      valEl.textContent = sp.fmt(init);
      head.appendChild(lbl);
      head.appendChild(valEl);

      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(sp.min);
      inp.max = String(sp.max);
      inp.step = String(sp.step);
      inp.value = String(init);
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        (this.cond as unknown as Record<string, number | boolean>)[sp.key] = v;
        valEl.textContent = sp.fmt(v);
        this.handlers.onSurfaceChange({ ...this.cond });
      });

      row.appendChild(head);
      row.appendChild(inp);
      this.wearBody.appendChild(row);
      this.sliderControls.push({ key: sp.key, input: inp, valEl, fmt: sp.fmt });
    });

    const humRow = document.createElement('div');
    humRow.className = 'seg-group';
    this.hum50Btn = document.createElement('button');
    this.hum50Btn.className = 'hw-btn';
    this.hum50Btn.textContent = 'MAINS: 50 Hz';
    this.hum50Btn.addEventListener('click', () => {
      this.cond.mainsHumHz = 50;
      this.syncSurfaceSliders();
      this.handlers.onSurfaceChange({ ...this.cond });
    });

    this.hum60Btn = document.createElement('button');
    this.hum60Btn.className = 'hw-btn active-cyan';
    this.hum60Btn.textContent = 'MAINS: 60 Hz';
    this.hum60Btn.addEventListener('click', () => {
      this.cond.mainsHumHz = 60;
      this.syncSurfaceSliders();
      this.handlers.onSurfaceChange({ ...this.cond });
    });

    this.groundBtn = document.createElement('button');
    this.groundBtn.className = 'hw-btn';
    this.groundBtn.style.gridColumn = 'span 2';
    this.groundBtn.textContent = 'GROUND LIFT: EARTHED (LOW HUM)';
    this.groundBtn.addEventListener('click', () => {
      this.cond.groundLift = !this.cond.groundLift;
      this.syncSurfaceSliders();
      this.handlers.onSurfaceChange({ ...this.cond });
    });

    humRow.appendChild(this.hum50Btn);
    humRow.appendChild(this.hum60Btn);
    humRow.appendChild(this.groundBtn);
    this.wearBody.appendChild(humRow);
    body.appendChild(secSurf);
    this.syncSurfaceSliders();

    // 3. Phono Stage
    const secPhono = document.createElement('div');
    secPhono.className = 'lab-section';
    const phonoHead = document.createElement('h4');
    phonoHead.innerHTML = `<span>3. Phono Stage Preamp</span>`;
    this.bypassBtn = document.createElement('button');
    this.bypassBtn.className = 'hw-btn';
    this.bypassBtn.textContent = 'A/B BYPASS: VINYL';
    this.bypassBtn.addEventListener('click', () => {
      this.setBypassAB(!this.bypassAB);
      this.handlers.onBypassABChange(this.bypassAB);
    });
    phonoHead.appendChild(this.bypassBtn);
    secPhono.appendChild(phonoHead);

    const preamps: { id: PreampId; label: string }[] = [
      { id: 'clean_riaa', label: 'Clean Reference RIAA' },
      { id: 'dj_internal', label: 'DJ / Internal Phono' },
      { id: 'warm_tube', label: 'Warm Tube Phono' },
      { id: 'raw_phono', label: 'Raw Phono (RIAA Bypass)' },
    ];
    const pGrid = document.createElement('div');
    pGrid.className = 'seg-group';
    preamps.forEach((p) => {
      const b = document.createElement('button');
      b.className = `hw-btn${p.id === this.currentPreamp ? ' active-cyan' : ''}`;
      b.textContent = p.label;
      b.addEventListener('click', () => {
        this.currentPreamp = p.id;
        this.preampButtons.forEach((btn, id) => btn.classList.toggle('active-cyan', id === p.id));
        this.handlers.onPreampChange(p.id);
      });
      this.preampButtons.set(p.id, b);
      pGrid.appendChild(b);
    });
    secPhono.appendChild(pGrid);

    const drvRow = document.createElement('div');
    drvRow.className = 'slider-row';
    const drvHead = document.createElement('div');
    drvHead.className = 'slider-head';
    drvHead.innerHTML = `<span>Preamp Input Gain / Drive</span>`;
    this.driveVal = document.createElement('span');
    this.driveVal.textContent = '1.00x';
    drvHead.appendChild(this.driveVal);
    this.driveInput = document.createElement('input');
    this.driveInput.type = 'range';
    this.driveInput.min = '0.4';
    this.driveInput.max = '2.4';
    this.driveInput.step = '0.05';
    this.driveInput.value = '1.0';
    this.driveInput.addEventListener('input', () => {
      const v = parseFloat(this.driveInput.value);
      this.driveVal.textContent = `${v.toFixed(2)}x`;
      this.handlers.onPreampDriveChange(v);
    });
    drvRow.appendChild(drvHead);
    drvRow.appendChild(this.driveInput);
    secPhono.appendChild(drvRow);
    body.appendChild(secPhono);

    // 4. Microscopic Groove Scope
    const secScope = document.createElement('div');
    secScope.className = 'lab-section';
    const scopeHead = document.createElement('h4');
    scopeHead.innerHTML = `<span>4. Microscopic Groove Scope</span>`;
    this.scopeToggleBtn = document.createElement('button');
    this.scopeToggleBtn.className = 'hw-btn';
    this.scopeToggleBtn.textContent = 'SCOPE: OFF';
    this.scopeToggleBtn.addEventListener('click', () => {
      this.scopeEnabled = !this.scopeEnabled;
      this.scopeToggleBtn.textContent = this.scopeEnabled ? 'SCOPE: LIVE' : 'SCOPE: OFF';
      this.scopeToggleBtn.classList.toggle('active-cyan', this.scopeEnabled);
      this.handlers.onScopeToggle(this.scopeEnabled);
      if (!this.scopeEnabled) this.scope.draw(undefined);
    });
    scopeHead.appendChild(this.scopeToggleBtn);
    secScope.appendChild(scopeHead);

    this.scopeCanvas = document.createElement('canvas');
    this.scopeCanvas.className = 'scope-canvas';
    secScope.appendChild(this.scopeCanvas);
    this.scope = new GrooveScope(this.scopeCanvas);
    this.scope.draw(undefined);
    body.appendChild(secScope);

    this.el.appendChild(body);
  }

  public setVtfAndAs(vtf: number, as: number): void {
    this.vtfInput.value = String(vtf);
    this.vtfVal.textContent = `${vtf.toFixed(2)} g`;
    this.asInput.value = String(as);
    this.asVal.textContent = as.toFixed(2);
    this.handlers.onVtfChange(vtf);
    this.handlers.onAntiskateChange(as);
  }

  public getVtf(): number {
    return parseFloat(this.vtfInput.value);
  }

  public getAntiskate(): number {
    return parseFloat(this.asInput.value);
  }

  public setBypassAB(on: boolean): void {
    this.bypassAB = on;
    this.bypassBtn.textContent = on ? 'A/B BYPASS: DIGITAL' : 'A/B BYPASS: VINYL';
    this.bypassBtn.classList.toggle('active-amber', on);
  }

  public syncSurfaceSliders(): void {
    this.pureHiFiBtn.textContent = this.cond.pureHiFi ? 'NO CLICKS: ON' : 'NO CLICKS: OFF';
    this.pureHiFiBtn.classList.toggle('active-green', this.cond.pureHiFi);
    this.wearBody.classList.toggle('wear-disabled', this.cond.pureHiFi);

    for (const sc of this.sliderControls) {
      const val = Number(this.cond[sc.key]);
      sc.input.value = String(val);
      sc.valEl.textContent = sc.fmt(val);
    }
    this.hum50Btn.classList.toggle('active-cyan', this.cond.mainsHumHz === 50);
    this.hum60Btn.classList.toggle('active-cyan', this.cond.mainsHumHz === 60);
    this.groundBtn.textContent = this.cond.groundLift
      ? 'GROUND LIFT: UNGROUNDED (+HUM)'
      : 'GROUND LIFT: EARTHED (LOW HUM)';
    this.groundBtn.classList.toggle('active-amber', this.cond.groundLift);
  }

  public toggle(force?: boolean): void {
    this.isOpen = force !== undefined ? force : !this.isOpen;
    this.el.classList.toggle('open', this.isOpen);
  }

  public updateTelemetry(tel: TelemetryData): void {
    if (this.scopeEnabled && this.isOpen && tel.microscope) {
      this.scope.draw(tel.microscope);
    }
  }

  public getCartridgeSpec() {
    return CARTRIDGES[this.currentCartridge];
  }
}
