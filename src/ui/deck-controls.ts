import { RPM33, RPM45, RPM78, R_PROGRAM, R_PROGRAM_MIN } from '../dsp/constants.ts';
import { PitchRange, TelemetryData } from '../types/vinyl.ts';

export interface DeckControlHandlers {
  onPowerToggle: (on: boolean) => void;
  onStartStop: () => void;
  onRpmChange: (rpm: number) => void;
  onReverseToggle: (rev: boolean) => void;
  onPitchChange: (pct: number) => void;
  onQuartzToggle: (on: boolean) => void;
  onRangeChange: (range: PitchRange) => void;
  onTorqueChange: (val: number) => void;
  onBrakeChange: (val: number) => void;
  onCueToggle: () => void;
  onNeedleLightToggle: (on: boolean) => void;
  onHotCue: (slot: number, setMode: boolean) => void;
  onVinylBrake: () => void;
  onSpinBack: () => void;
  onAddScratch: () => void;
  onKnockTable: () => void;
}

export class DeckControls {
  public powerOn = true;
  public motorOn = false;
  public currentRpm: number = RPM33;
  public reverseOn = false;
  public quartzOn = false;
  public pitchRange: PitchRange = 8;
  public pitchPct = 0; // -50..+50
  public torqueVal = 0.78;
  public brakeVal = 0.15;
  public cueUp = true;
  public needleLightOn = true;
  public hotCues: (number | null)[] = [
    R_PROGRAM - 0.003,
    R_PROGRAM - 0.015,
    R_PROGRAM - 0.032,
    R_PROGRAM - 0.052,
  ];

  private leftCluster: HTMLDivElement;
  private rightCluster: HTMLDivElement;

  private powerBtn!: HTMLButtonElement;
  private startBtn!: HTMLButtonElement;
  private battleStartBtn!: HTMLButtonElement;
  private revBtn!: HTMLButtonElement;
  private rpmBtns: HTMLButtonElement[] = [];
  private padBtns: HTMLButtonElement[] = [];

  private torquePointer!: HTMLDivElement;
  private torqueReadout!: HTMLSpanElement;
  private brakePointer!: HTMLDivElement;
  private brakeReadout!: HTMLSpanElement;

  private cueBtn!: HTMLButtonElement;
  private lightBtn!: HTMLButtonElement;
  private armMetaEl!: HTMLDivElement;

  private lcdPitchEl!: HTMLSpanElement;
  private lcdRpmEl!: HTMLSpanElement;
  private lcdRangeEl!: HTMLSpanElement;
  private lcdModeEl!: HTMLSpanElement;
  private lcdStatusEl!: HTMLDivElement;

  private rangeBtn!: HTMLButtonElement;
  private quartzBtn!: HTMLButtonElement;
  private faderWell!: HTMLDivElement;
  private faderCap!: HTMLDivElement;
  private faderLed!: HTMLDivElement;
  private faderScaleTop!: HTMLSpanElement;
  private faderScaleMidTop!: HTMLSpanElement;
  private faderScaleMidBot!: HTMLSpanElement;
  private faderScaleBot!: HTMLSpanElement;

  private cuttingMessage = '';

  constructor(private deckEl: HTMLElement, private handlers: DeckControlHandlers) {
    this.leftCluster = document.createElement('div');
    this.leftCluster.className = 'left-cluster';
    this.rightCluster = document.createElement('div');
    this.rightCluster.className = 'right-cluster';

    this.buildLeftCluster();
    this.buildRightCluster();

    this.deckEl.appendChild(this.leftCluster);
    this.deckEl.appendChild(this.rightCluster);
    this.refreshVisuals();
  }

  private buildLeftCluster(): void {
    // 8 Backlit Performance Pads
    const padBank = document.createElement('div');
    padBank.className = 'pad-bank';
    padBank.innerHTML = `<div class="section-label"><span>PERFORMANCE PADS</span><span>SHIFT=SET</span></div>`;
    const grid = document.createElement('div');
    grid.className = 'pads-grid';

    const labels = [
      { title: 'CUE 1', cls: 'cue-pad stored' },
      { title: 'CUE 2', cls: 'cue-pad stored' },
      { title: 'CUE 3', cls: 'cue-pad stored' },
      { title: 'CUE 4', cls: 'cue-pad stored' },
      { title: 'V.BRAKE', cls: 'fx-amber' },
      { title: 'SPINBACK', cls: 'fx-amber' },
      { title: 'SCRATCH+', cls: 'fx-red' },
      { title: 'KNOCK [K]', cls: 'fx-red' },
    ];

    labels.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.className = `perf-pad ${item.cls}`;
      btn.innerHTML = `<span class="pad-idx">PAD ${idx + 1}</span><span>${item.title}</span>`;
      btn.title = idx < 4 ? 'Click: Jump to Hot Cue | Shift+Click / Right-Click: Store current groove' : item.title;
      btn.addEventListener('click', (ev) => {
        if (idx < 4) {
          this.handlers.onHotCue(idx, ev.shiftKey);
        } else if (idx === 4) {
          this.handlers.onVinylBrake();
        } else if (idx === 5) {
          this.handlers.onSpinBack();
        } else if (idx === 6) {
          this.handlers.onAddScratch();
        } else {
          this.handlers.onKnockTable();
        }
      });
      if (idx < 4) {
        btn.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          this.handlers.onHotCue(idx, true);
        });
      }
      this.padBtns.push(btn);
      grid.appendChild(btn);
    });
    padBank.appendChild(grid);

    // Transport: Power, RPM, Reverse, Start/Stop
    const transport = document.createElement('div');
    transport.className = 'transport-panel';

    const pRow = document.createElement('div');
    pRow.className = 'power-row';
    pRow.innerHTML = `<span class="section-label" style="margin:0">POWER / STROBE</span>`;
    this.powerBtn = document.createElement('button');
    this.powerBtn.className = 'power-dial on';
    this.powerBtn.title = 'Turntable Mains Power Dial';
    this.powerBtn.addEventListener('click', () => {
      this.powerOn = !this.powerOn;
      this.handlers.onPowerToggle(this.powerOn);
      this.refreshVisuals();
    });
    pRow.appendChild(this.powerBtn);
    transport.appendChild(pRow);

    const rpmRow = document.createElement('div');
    rpmRow.className = 'rpm-row';
    const rpms: { label: string; val: number }[] = [
      { label: '33', val: RPM33 },
      { label: '45', val: RPM45 },
      { label: '78', val: RPM78 },
    ];
    rpms.forEach((r) => {
      const b = document.createElement('button');
      b.className = 'rpm-btn';
      b.textContent = r.label;
      b.addEventListener('click', () => {
        this.currentRpm = r.val;
        this.handlers.onRpmChange(r.val);
        this.refreshVisuals();
      });
      this.rpmBtns.push(b);
      rpmRow.appendChild(b);
    });
    transport.appendChild(rpmRow);

    this.revBtn = document.createElement('button');
    this.revBtn.className = 'reverse-btn';
    this.revBtn.textContent = 'REVERSE';
    this.revBtn.addEventListener('click', () => {
      this.reverseOn = !this.reverseOn;
      this.handlers.onReverseToggle(this.reverseOn);
      this.refreshVisuals();
    });
    transport.appendChild(this.revBtn);

    this.startBtn = document.createElement('button');
    this.startBtn.className = 'start-stop-btn';
    this.startBtn.innerHTML = `<span class="dot"></span><span>START / STOP</span>`;
    this.startBtn.title = 'Start / Stop Motor (Space)';
    this.startBtn.addEventListener('click', () => this.handlers.onStartStop());
    transport.appendChild(this.startBtn);

    this.battleStartBtn = document.createElement('button');
    this.battleStartBtn.className = 'reverse-btn';
    this.battleStartBtn.textContent = 'BATTLE START / STOP';
    this.battleStartBtn.title = 'Secondary Battle-Style Start / Stop (Space)';
    this.battleStartBtn.addEventListener('click', () => this.handlers.onStartStop());
    transport.appendChild(this.battleStartBtn);

    this.leftCluster.appendChild(padBank);
    this.leftCluster.appendChild(transport);
  }

  private buildRightCluster(): void {
    // 1. Torque & Brake Physical Rotary Knobs
    const knobsCard = document.createElement('div');
    knobsCard.className = 'knobs-card';
    knobsCard.innerHTML = `<div class="section-label"><span>DIRECT DRIVE</span><span>4.5 KG·CM</span></div>`;
    const kRow = document.createElement('div');
    kRow.className = 'knobs-row';

    const makeKnob = (
      label: string,
      initVal: number,
      onChange: (v: number) => void
    ): { wrap: HTMLDivElement; pointer: HTMLDivElement; valEl: HTMLSpanElement } => {
      const wrap = document.createElement('div');
      wrap.className = 'rotary-wrap';
      const knob = document.createElement('div');
      knob.className = 'rotary-knob';
      const pointer = document.createElement('div');
      pointer.className = 'rotary-knob-pointer';
      knob.appendChild(pointer);
      const lbl = document.createElement('span');
      lbl.className = 'rotary-label';
      lbl.textContent = label;
      const valEl = document.createElement('span');
      valEl.className = 'rotary-val';

      let val = initVal;
      let startY = 0;
      let startVal = initVal;
      const apply = (v: number) => {
        val = Math.max(0, Math.min(1, v));
        onChange(val);
      };

      knob.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        startY = ev.clientY;
        startVal = val;
        knob.setPointerCapture(ev.pointerId);
        const onMove = (m: PointerEvent) => {
          const sens = m.shiftKey ? 450 : 140;
          apply(startVal + (startY - m.clientY) / sens);
        };
        const onUp = (u: PointerEvent) => {
          knob.releasePointerCapture(u.pointerId);
          knob.removeEventListener('pointermove', onMove);
          knob.removeEventListener('pointerup', onUp);
        };
        knob.addEventListener('pointermove', onMove);
        knob.addEventListener('pointerup', onUp);
      });
      knob.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        apply(val - Math.sign(ev.deltaY) * (ev.shiftKey ? 0.01 : 0.04));
      });

      wrap.appendChild(lbl);
      wrap.appendChild(knob);
      wrap.appendChild(valEl);
      return { wrap, pointer, valEl };
    };

    const tKnob = makeKnob('TORQUE', this.torqueVal, (v) => {
      this.torqueVal = v;
      this.handlers.onTorqueChange(v);
      this.refreshVisuals();
    });
    this.torquePointer = tKnob.pointer;
    this.torqueReadout = tKnob.valEl;

    const bKnob = makeKnob('BRAKE', this.brakeVal, (v) => {
      this.brakeVal = v;
      this.handlers.onBrakeChange(v);
      this.refreshVisuals();
    });
    this.brakePointer = bKnob.pointer;
    this.brakeReadout = bKnob.valEl;

    kRow.appendChild(tKnob.wrap);
    kRow.appendChild(bKnob.wrap);
    knobsCard.appendChild(kRow);

    // 2. Tonearm Aux Card
    const armCard = document.createElement('div');
    armCard.className = 'arm-aux-card';
    const btnRow = document.createElement('div');
    btnRow.className = 'arm-btn-row';

    this.cueBtn = document.createElement('button');
    this.cueBtn.className = 'hw-btn';
    this.cueBtn.textContent = 'CUE: UP';
    this.cueBtn.title = 'Lift / Lower Tonearm (L)';
    this.cueBtn.addEventListener('click', () => this.handlers.onCueToggle());

    this.lightBtn = document.createElement('button');
    this.lightBtn.className = 'hw-btn active-cyan';
    this.lightBtn.textContent = 'LED: ON';
    this.lightBtn.addEventListener('click', () => {
      this.needleLightOn = !this.needleLightOn;
      this.handlers.onNeedleLightToggle(this.needleLightOn);
      this.refreshVisuals();
    });

    btnRow.appendChild(this.cueBtn);
    btnRow.appendChild(this.lightBtn);
    this.armMetaEl = document.createElement('div');
    this.armMetaEl.className = 'arm-meta';
    this.armMetaEl.innerHTML = `<span>VTF 3.0g</span><span>AS 3.0</span>`;
    armCard.appendChild(btnRow);
    armCard.appendChild(this.armMetaEl);

    // 3. RP-8000 Digital LCD Display
    const lcd = document.createElement('div');
    lcd.className = 'lcd-panel';
    lcd.innerHTML = `
      <div class="lcd-main">
        <span id="lcd-pitch">+0.00%</span>
        <span id="lcd-rpm" style="font-size:13px">00.0</span>
      </div>
      <div class="lcd-sub">
        <span id="lcd-range">RNG ±8%</span>
        <span id="lcd-mode">QUARTZ OFF</span>
      </div>
      <div class="lcd-status" id="lcd-status">READY • MASTER LACQUER</div>
    `;
    this.lcdPitchEl = lcd.querySelector('#lcd-pitch')!;
    this.lcdRpmEl = lcd.querySelector('#lcd-rpm')!;
    this.lcdRangeEl = lcd.querySelector('#lcd-range')!;
    this.lcdModeEl = lcd.querySelector('#lcd-mode')!;
    this.lcdStatusEl = lcd.querySelector('#lcd-status')!;

    // 4. Continuous High-Resolution Pitch Fader (no discrete +3/+6/+12 buttons!)
    const pitchCard = document.createElement('div');
    pitchCard.className = 'pitch-card';

    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'pitch-controls-row';
    this.rangeBtn = document.createElement('button');
    this.rangeBtn.textContent = '±8 / 16 / 50';
    this.rangeBtn.title = 'Select pitch fader travel scale (±8%, ±16%, ±50%)';
    this.rangeBtn.addEventListener('click', () => {
      const order: PitchRange[] = [8, 16, 50];
      const next = order[(order.indexOf(this.pitchRange) + 1) % order.length];
      this.pitchRange = next;
      // Smoothly clamp or re-map pitch within new scale
      this.pitchPct = Math.max(-next, Math.min(next, this.pitchPct));
      this.handlers.onRangeChange(next);
      this.handlers.onPitchChange(this.pitchPct);
      this.refreshVisuals();
    });

    this.quartzBtn = document.createElement('button');
    this.quartzBtn.textContent = 'QUARTZ';
    this.quartzBtn.title = 'Quartz Lock 0.00% (smooth lock/reset)';
    this.quartzBtn.addEventListener('click', () => {
      this.quartzOn = !this.quartzOn;
      if (this.quartzOn) {
        this.pitchPct = 0;
        this.handlers.onPitchChange(0);
      }
      this.handlers.onQuartzToggle(this.quartzOn);
      this.refreshVisuals();
    });

    ctrlRow.appendChild(this.rangeBtn);
    ctrlRow.appendChild(this.quartzBtn);
    pitchCard.appendChild(ctrlRow);

    this.faderWell = document.createElement('div');
    this.faderWell.className = 'fader-well';
    this.faderWell.title = 'Continuous Pitch Fader (Drag, Shift+Drag for 0.01% micro-fine, Wheel, Double-Click=0%)';

    const scaleEl = document.createElement('div');
    scaleEl.className = 'fader-scale';
    scaleEl.innerHTML = `
      <div class="fader-tick-row"><span id="ft-top">-8%</span><span class="fader-tick-line"></span></div>
      <div class="fader-tick-row"><span id="ft-mt">-4%</span><span class="fader-tick-line"></span></div>
      <div class="fader-tick-row"><span>0%</span><span class="fader-tick-line"></span></div>
      <div class="fader-tick-row"><span id="ft-mb">+4%</span><span class="fader-tick-line"></span></div>
      <div class="fader-tick-row"><span id="ft-bot">+8%</span><span class="fader-tick-line"></span></div>
    `;
    this.faderScaleTop = scaleEl.querySelector('#ft-top')!;
    this.faderScaleMidTop = scaleEl.querySelector('#ft-mt')!;
    this.faderScaleMidBot = scaleEl.querySelector('#ft-mb')!;
    this.faderScaleBot = scaleEl.querySelector('#ft-bot')!;

    const slot = document.createElement('div');
    slot.className = 'fader-slot';
    this.faderLed = document.createElement('div');
    this.faderLed.className = 'fader-center-led locked';
    this.faderCap = document.createElement('div');
    this.faderCap.className = 'fader-cap';
    slot.appendChild(this.faderLed);
    slot.appendChild(this.faderCap);

    this.faderWell.appendChild(scaleEl);
    this.faderWell.appendChild(slot);
    pitchCard.appendChild(this.faderWell);

    this.bindFaderInteractions();

    this.rightCluster.appendChild(knobsCard);
    this.rightCluster.appendChild(armCard);
    this.rightCluster.appendChild(lcd);
    this.rightCluster.appendChild(pitchCard);
  }

  private bindFaderInteractions(): void {
    let dragging = false;
    let lastY = 0;

    const updateFromClientY = (clientY: number) => {
      const rect = this.faderWell.getBoundingClientRect();
      const pad = 16;
      const usable = Math.max(40, rect.height - pad * 2);
      const norm = Math.max(0, Math.min(1, (clientY - rect.top - pad) / usable));
      // Top = -range, Bottom = +range (standard DJ turntable fader orientation!)
      const pct = (norm * 2 - 1) * this.pitchRange;
      this.setPitchValue(pct);
    };

    this.faderWell.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      dragging = true;
      lastY = ev.clientY;
      this.faderWell.setPointerCapture(ev.pointerId);
      if (!ev.shiftKey) {
        updateFromClientY(ev.clientY);
      }
    });

    this.faderWell.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      if (ev.shiftKey) {
        // Micro-fine 0.01% per pixel sensitivity
        const dy = ev.clientY - lastY;
        lastY = ev.clientY;
        const microScale = this.pitchRange * 0.0025;
        this.setPitchValue(this.pitchPct + dy * microScale);
      } else {
        lastY = ev.clientY;
        updateFromClientY(ev.clientY);
      }
    });

    const endDrag = (ev: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (this.faderWell.hasPointerCapture(ev.pointerId)) {
        this.faderWell.releasePointerCapture(ev.pointerId);
      }
    };
    this.faderWell.addEventListener('pointerup', endDrag);
    this.faderWell.addEventListener('pointercancel', endDrag);

    this.faderWell.addEventListener('dblclick', () => {
      this.setPitchValue(0);
    });

    this.faderWell.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const step = ev.shiftKey ? 0.01 : Math.max(0.05, this.pitchRange * 0.008);
      this.setPitchValue(this.pitchPct + Math.sign(ev.deltaY) * step);
    });
  }

  private setPitchValue(pct: number): void {
    const clamped = Math.max(-this.pitchRange, Math.min(this.pitchRange, pct));
    // Soft center snap only within +/-0.02% when dragging normally
    this.pitchPct = Math.abs(clamped) < 0.02 ? 0 : Math.round(clamped * 100) / 100;
    if (this.quartzOn && this.pitchPct !== 0) {
      this.quartzOn = false;
      this.handlers.onQuartzToggle(false);
    }
    this.handlers.onPitchChange(this.pitchPct);
    this.refreshVisuals();
  }

  public setArmMeta(vtf: number, antiskate: number): void {
    this.armMetaEl.innerHTML = `<span>VTF ${vtf.toFixed(1)}g</span><span>AS ${antiskate.toFixed(1)}</span>`;
  }

  public setCuttingStatus(msg: string): void {
    this.cuttingMessage = msg;
    this.refreshVisuals();
  }

  public syncHotCuePad(slot: number, radius: number | null): void {
    this.hotCues[slot] = radius;
    const btn = this.padBtns[slot];
    if (btn) {
      btn.classList.toggle('stored', radius !== null);
    }
  }

  public getHotCueRadius(slot: number): number | null {
    return this.hotCues[slot] ?? null;
  }

  public static clampCueRadius(r: number): number {
    return Math.max(R_PROGRAM_MIN + 0.001, Math.min(R_PROGRAM - 0.001, r));
  }

  public refreshVisuals(tel?: TelemetryData): void {
    if (tel) {
      this.motorOn = tel.motor;
      this.powerOn = tel.power;
      this.cueUp = tel.cueUp;
      this.reverseOn = tel.reverse;
    }

    this.powerBtn.classList.toggle('on', this.powerOn);
    this.startBtn.classList.toggle('running', this.motorOn && this.powerOn);
    this.battleStartBtn.classList.toggle('active', this.motorOn && this.powerOn);
    this.revBtn.classList.toggle('active', this.reverseOn);
    this.cueBtn.textContent = this.cueUp ? 'CUE: UP' : 'CUE: DOWN';
    this.cueBtn.classList.toggle('active-amber', !this.cueUp);
    this.lightBtn.textContent = this.needleLightOn ? 'LED: ON' : 'LED: OFF';
    this.lightBtn.classList.toggle('active-cyan', this.needleLightOn);

    const rpms = [RPM33, RPM45, RPM78];
    this.rpmBtns.forEach((b, i) => {
      b.classList.toggle('active', Math.abs(this.currentRpm - rpms[i]) < 0.5);
    });

    // Torque & Brake rotary angles (-135 to +135 deg)
    const tDeg = -135 + this.torqueVal * 270;
    const bDeg = -135 + this.brakeVal * 270;
    this.torquePointer.style.transform = `rotate(${tDeg}deg)`;
    this.torqueReadout.textContent = `${Math.round(this.torqueVal * 100)}%`;
    this.brakePointer.style.transform = `rotate(${bDeg}deg)`;
    this.brakeReadout.textContent = `${(0.15 + this.brakeVal * 4.5).toFixed(1)}s`;

    // Pitch Fader cap position & scales
    const norm = (this.pitchPct / this.pitchRange + 1) * 0.5;
    this.faderCap.style.top = `${(norm * 100).toFixed(2)}%`;
    this.faderLed.classList.toggle('locked', Math.abs(this.pitchPct) < 0.03 || this.quartzOn);
    this.quartzBtn.classList.toggle('active', this.quartzOn);
    this.faderScaleTop.textContent = `-${this.pitchRange}%`;
    this.faderScaleMidTop.textContent = `-${this.pitchRange / 2}%`;
    this.faderScaleMidBot.textContent = `+${this.pitchRange / 2}%`;
    this.faderScaleBot.textContent = `+${this.pitchRange}%`;

    // LCD Display
    const shownPitch = this.quartzOn ? 0 : this.pitchPct;
    const sign = shownPitch > 0 ? '+' : shownPitch < 0 ? '-' : '+';
    this.lcdPitchEl.textContent = `${sign}${Math.abs(shownPitch).toFixed(2)}%`;
    const effRpm = tel ? Math.abs(tel.effectiveRpm) : 0;
    this.lcdRpmEl.textContent = `${effRpm.toFixed(1)} RPM`;
    this.lcdRangeEl.textContent = `RNG ±${this.pitchRange}%`;
    this.lcdModeEl.textContent = this.quartzOn ? 'QUARTZ LOCK' : this.reverseOn ? 'REV ACTIVE' : 'PITCH CTRL';

    if (this.cuttingMessage) {
      this.lcdStatusEl.textContent = this.cuttingMessage;
      this.lcdStatusEl.style.color = '#38e2ff';
    } else if (tel?.inLockedGroove) {
      this.lcdStatusEl.textContent = 'LOCKED GROOVE • END OF SIDE';
      this.lcdStatusEl.style.color = '#f59e0b';
    } else if (tel?.hand) {
      this.lcdStatusEl.textContent = 'MANUAL TONEARM CUEING';
      this.lcdStatusEl.style.color = '#38e2ff';
    } else if (tel && !tel.cueUp && tel.loss > 0.08) {
      this.lcdStatusEl.textContent = 'WARNING: MISTRACKING (CHECK VTF)';
      this.lcdStatusEl.style.color = '#ff3b4e';
    } else {
      this.lcdStatusEl.textContent = this.motorOn && this.powerOn ? 'DIRECT DRIVE LOCKED' : 'MOTOR STANDBY';
      this.lcdStatusEl.style.color = '#7ccbe0';
    }
  }
}
