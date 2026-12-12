import './ui/styles.css';
import { AudioController } from './audio/audio-controller.ts';
import { DeckRenderer } from './render/deck-renderer.ts';
import { DeckControls } from './ui/deck-controls.ts';
import { StudioDrawer } from './ui/studio-drawer.ts';
import { RecorderUI } from './ui/recorder-ui.ts';
import { alphaForRadius, grooveRadius, R_LEADIN, R_PROGRAM } from './dsp/constants.ts';
import { TelemetryData } from './types/vinyl.ts';

const SUPPORTED_EXT = new Set(['wav', 'flac', 'mp3', 'ogg']);

function isSupportedAudioFile(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return SUPPORTED_EXT.has(ext);
}

async function bootstrap(): Promise<void> {
  const appRoot = document.getElementById('app')!;
  const shell = document.createElement('div');
  shell.className = 'app-shell';

  const audio = new AudioController();

  // Drag & Drop Overlay + Cutting Banner
  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'drop-overlay';
  dropOverlay.innerHTML = `
    <div class="drop-ring">
      <h2>DROP AUDIO ON PLATTER</h2>
      <p>WAV • FLAC • MP3 • OGG</p>
      <p style="margin-top:8px; color:#9aa7b8;">Auto-cuts 45°/45° Master Lacquer with RIAA pre-emphasis</p>
    </div>
  `;

  const cuttingBanner = document.createElement('div');
  cuttingBanner.className = 'cutting-banner';
  cuttingBanner.innerHTML = `
    <div class="cutting-title" id="cut-label">Cutting Master Lacquer... 0%</div>
    <div class="cutting-bar"><div class="cutting-fill" id="cut-fill"></div></div>
  `;
  const cutLabelEl = cuttingBanner.querySelector('#cut-label') as HTMLDivElement;
  const cutFillEl = cuttingBanner.querySelector('#cut-fill') as HTMLDivElement;

  let lastTel: TelemetryData | null = null;
  let motorState = false;
  let cueState = true;

  const ensureAudioAndMotor = async () => {
    await audio.ensureResumed();
  };

  const toggleStartStop = async () => {
    await ensureAudioAndMotor();
    motorState = !motorState;
    if (motorState) {
      audio.setPower(true);
    }
    audio.setMotor(motorState);
    if (motorState) {
      if (!lastTel || lastTel.r > R_LEADIN) {
        const rec = audio.currentRecord;
        const startR = rec
          ? grooveRadius(rec.rTab, (rec.tracks[0]?.theta0 ?? 0) + 0.05)
          : R_PROGRAM - 0.001;
        audio.cueTo(alphaForRadius(startR));
        cueState = false;
      } else if (cueState) {
        cueState = false;
        audio.setCue(false);
      }
    }
  };

  // Top Recorder / Studio Bar
  const recorderUI = new RecorderUI({
    onLoadTrackClick: async () => {
      try {
        await ensureAudioAndMotor();
        if (window.rp8000API) {
          const file = await window.rp8000API.openAudioFile();
          if (file) {
            await audio.loadAudioBuffer(file.data, file.name);
          }
        } else {
          const inp = document.createElement('input');
          inp.type = 'file';
          inp.accept = '.wav,.flac,.mp3,.ogg,audio/*';
          inp.onchange = async () => {
            try {
              const f = inp.files?.[0];
              if (f) await audio.loadAudioBuffer(await f.arrayBuffer(), f.name);
            } catch (err) {
              console.error('Load track failed:', err);
              deckControls.setCuttingStatus(`DECODE ERR: ${err instanceof Error ? err.message : String(err)}`);
            }
          };
          inp.click();
        }
      } catch (err) {
        console.error('Open audio dialog/decode failed:', err);
        deckControls.setCuttingStatus(`LOAD ERR: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    onStartRec: () => {
      audio.startRecording();
    },
    onStopRec: () => {
      return audio.stopRecording();
    },
    onPureHiFiToggle: () => {
      drawer.cond.pureHiFi = !drawer.cond.pureHiFi;
      drawer.syncSurfaceSliders();
      recorderUI.setPureHiFiVisual(drawer.cond.pureHiFi);
      audio.setSurfaceCondition({ ...drawer.cond });
      renderer.setScratches(drawer.cond.pureHiFi ? [] : audio.scratches, drawer.cond.scratchesSeverity);
      renderer.setOffCenterMm(drawer.cond.pureHiFi ? 0 : drawer.cond.offCenterMm);
    },
    onBypassToggle: () => {
      const next = !drawer.bypassAB;
      drawer.setBypassAB(next);
      recorderUI.setBypassVisual(next);
      audio.setBypassAB(next);
    },
    onKnockClick: () => {
      audio.bump(2.2);
    },
    onLabToggle: () => {
      drawer.toggle();
    },
    getAudioContext: () => audio.ctx,
  });

  // Main Stage & RP-8000 Deck Chassis
  const stage = document.createElement('main');
  stage.className = 'stage';

  const deckEl = document.createElement('div');
  deckEl.className = 'rp8000-deck';

  const canvas = document.createElement('canvas');
  canvas.className = 'deck-canvas';
  deckEl.appendChild(canvas);

  const renderer = new DeckRenderer(canvas, {
    onVinylGrab: async (on) => {
      await ensureAudioAndMotor();
      audio.platterHand(on);
    },
    onVinylMove: (dTheta) => {
      audio.platterMove(dTheta);
    },
    onRimGrab: async (on) => {
      await ensureAudioAndMotor();
      audio.rimHand(on);
    },
    onRimMove: (dTheta) => {
      audio.rimMove(dTheta);
    },
    onArmGrab: async (on, alpha) => {
      await ensureAudioAndMotor();
      audio.hand(on, alpha);
      if (!on) {
        cueState = false;
      }
    },
    onArmCueRadius: async (r) => {
      await ensureAudioAndMotor();
      audio.jumpToRadius(r);
      cueState = false;
    },
  });

  const deckControls = new DeckControls(deckEl, {
    onPowerToggle: async (on) => {
      await ensureAudioAndMotor();
      audio.setPower(on);
    },
    onStartStop: toggleStartStop,
    onRpmChange: async (rpm) => {
      await ensureAudioAndMotor();
      audio.setRpm(rpm);
    },
    onReverseToggle: async (rev) => {
      await ensureAudioAndMotor();
      audio.setReverse(rev);
    },
    onPitchChange: (pct) => {
      audio.setPitch(pct);
    },
    onQuartzToggle: (on) => {
      audio.setQuartz(on);
    },
    onRangeChange: () => {},
    onTorqueChange: (val) => {
      audio.setTorque(val);
    },
    onBrakeChange: (val) => {
      audio.setBrake(val);
    },
    onCueToggle: async () => {
      await ensureAudioAndMotor();
      cueState = !cueState;
      audio.setCue(cueState);
    },
    onNeedleLightToggle: (on) => {
      renderer.setNeedleLight(on);
    },
    onHotCue: async (slot, setMode) => {
      await ensureAudioAndMotor();
      if (setMode) {
        if (lastTel && lastTel.r <= R_PROGRAM && lastTel.r >= 0.054) {
          const r = DeckControls.clampCueRadius(lastTel.r);
          deckControls.syncHotCuePad(slot, r);
        }
      } else {
        const r = deckControls.getHotCueRadius(slot);
        if (r !== null) {
          audio.jumpToRadius(r);
          cueState = false;
        }
      }
    },
    onVinylBrake: async () => {
      await ensureAudioAndMotor();
      motorState = false;
      audio.setBrake(0.85);
      deckControls.brakeVal = 0.85;
      deckControls.refreshVisuals();
      audio.setMotor(false);
    },
    onSpinBack: async () => {
      await ensureAudioAndMotor();
      audio.spinBack(28);
    },
    onAddScratch: () => {
      audio.addScratch();
    },
    onKnockTable: () => {
      audio.bump(2.2);
    },
  });

  const drawer = new StudioDrawer({
    onCartridgeChange: (id) => {
      audio.setCartridge(id);
      renderer.setCartridge(id);
    },
    onVtfChange: (g) => {
      audio.setVtf(g);
      deckControls.setArmMeta(g, drawer.getAntiskate());
    },
    onAntiskateChange: (g) => {
      audio.setAntiskate(g);
      deckControls.setArmMeta(drawer.getVtf(), g);
    },
    onCapacitanceChange: (pf) => {
      audio.setCapacitance(pf);
    },
    onSurfaceChange: (cond) => {
      audio.setSurfaceCondition(cond);
      recorderUI.setPureHiFiVisual(cond.pureHiFi);
      renderer.setScratches(cond.pureHiFi ? [] : audio.scratches, cond.scratchesSeverity);
      renderer.setOffCenterMm(cond.pureHiFi ? 0 : cond.offCenterMm);
    },
    onAddScratch: () => {
      audio.addScratch();
    },
    onPreampChange: (id) => {
      audio.setPreamp(id);
    },
    onPreampDriveChange: (val) => {
      audio.setPreampDrive(val);
    },
    onBypassABChange: (on) => {
      audio.setBypassAB(on);
      recorderUI.setBypassVisual(on);
    },
    onScopeToggle: (on) => {
      audio.setScopeEnabled(on);
    },
  });

  stage.appendChild(deckEl);
  shell.appendChild(recorderUI.topBar);
  shell.appendChild(stage);
  shell.appendChild(drawer.el);
  shell.appendChild(cuttingBanner);
  shell.appendChild(dropOverlay);
  shell.appendChild(recorderUI.modalBackdrop);
  appRoot.appendChild(shell);

  // Wire audio callbacks
  audio.onLatheProgress = (ev) => {
    cuttingBanner.classList.add('visible');
    const txt = `Cutting Master Lacquer... ${Math.round(ev.pct)}% (${ev.stage})`;
    cutLabelEl.textContent = txt;
    cutFillEl.style.width = `${ev.pct}%`;
    deckControls.setCuttingStatus(`CUTTING ${Math.round(ev.pct)}%`);
  };

  audio.onRecordCut = (rec, isUserTrack, coverArt) => {
    cuttingBanner.classList.remove('visible');
    deckControls.setCuttingStatus('');
    recorderUI.setTrackTitle(`${rec.title} (${Math.round(rec.durationSec)}s)`);
    renderer.setRecord(rec, deckControls.currentRpm, coverArt);

    const t0 = rec.tracks[0]?.theta0 ?? 0;
    const t1 = rec.tracks[0]?.theta1 ?? Math.max(t0 + 1, rec.thetaLock);
    const startTheta = t0 + 0.05;
    const startR = grooveRadius(rec.rTab, startTheta);

    // Distribute 4 Hot Cues across 0%, 25%, 50%, 75% of the cut track
    for (let slot = 0; slot < 4; slot++) {
      const th = t0 + (slot * 0.25) * (t1 - t0);
      deckControls.syncHotCuePad(slot, grooveRadius(rec.rTab, th));
    }

    if (isUserTrack) {
      audio.setPower(true);
      audio.setMotor(true);
      motorState = true;
      cueState = false;
    }
    audio.cueTo(alphaForRadius(startR));
  };

  audio.onLatheError = (msg) => {
    cuttingBanner.classList.remove('visible');
    deckControls.setCuttingStatus(`ERR: ${msg}`);
  };

  audio.onScratchesChanged = (scratches) => {
    drawer.cond.scratchesCount = Math.min(16, Math.max(drawer.cond.scratchesCount, scratches.length));
    drawer.syncSurfaceSliders();
    recorderUI.setPureHiFiVisual(drawer.cond.pureHiFi);
    renderer.setScratches(drawer.cond.pureHiFi ? [] : scratches, drawer.cond.scratchesSeverity);
  };

  audio.onTelemetry = (tel) => {
    lastTel = tel;
    motorState = tel.motor;
    cueState = tel.cueUp;
    renderer.updateTelemetry(tel);
    deckControls.refreshVisuals(tel);
    recorderUI.updateTelemetry(tel);
    drawer.updateTelemetry(tel);
  };

  // Drag & Drop across entire window
  let dragDepth = 0;
  window.addEventListener('dragenter', (ev) => {
    ev.preventDefault();
    dragDepth++;
    dropOverlay.classList.add('visible');
  });
  window.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (ev) => {
    ev.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.remove('visible');
  });
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove('visible');
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    if (!isSupportedAudioFile(file.name)) {
      deckControls.setCuttingStatus('UNSUPPORTED FORMAT (USE WAV/FLAC/MP3/OGG)');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      await audio.loadAudioBuffer(buf, file.name);
    } catch (err) {
      deckControls.setCuttingStatus(`DECODE ERROR: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  // Global keyboard shortcuts
  window.addEventListener('keydown', async (ev) => {
    const tag = (ev.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' && (ev.target as HTMLInputElement).type !== 'range') return;

    if (ev.code === 'Space') {
      ev.preventDefault();
      await toggleStartStop();
    } else if (ev.code === 'KeyR' && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      await ensureAudioAndMotor();
      recorderUI.toggleRecording();
    } else if (ev.code === 'KeyL') {
      ev.preventDefault();
      await ensureAudioAndMotor();
      cueState = !cueState;
      audio.setCue(cueState);
    } else if (ev.code === 'KeyK') {
      ev.preventDefault();
      audio.bump(2.2);
    } else if (ev.code === 'Tab') {
      ev.preventDefault();
      drawer.toggle();
    } else if (ev.key >= '1' && ev.key <= '4') {
      const slot = parseInt(ev.key, 10) - 1;
      const r = deckControls.getHotCueRadius(slot);
      if (r !== null) {
        await ensureAudioAndMotor();
        audio.jumpToRadius(r);
      }
    }
  });

  // Unlock AudioContext on first user interaction anywhere on the page
  const unlock = async () => {
    await audio.ensureResumed();
    window.removeEventListener('pointerdown', unlock);
  };
  window.addEventListener('pointerdown', unlock);

  // Initialize audio & cut internal test pressing immediately
  await audio.init();
  audio.setCartridge('concorde_dj');
  audio.setSurfaceCondition(drawer.cond);
  recorderUI.setPureHiFiVisual(drawer.cond.pureHiFi);
  renderer.setOffCenterMm(drawer.cond.pureHiFi ? 0 : drawer.cond.offCenterMm);
  audio.cutDemoTrack();

  // 60 FPS WebGL2 render loop
  const frame = (now: number) => {
    renderer.render(now);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Vinyl-Pro:', err);
});
