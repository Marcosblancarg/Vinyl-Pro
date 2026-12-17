import './ui/styles.css';
import { AudioController } from './audio/audio-controller.ts';
import { BackgroundAudioKeeper } from './audio/background-audio.ts';
import { DeckRenderer } from './render/deck-renderer.ts';
import { DeckControls } from './ui/deck-controls.ts';
import { StudioDrawer } from './ui/studio-drawer.ts';
import { RecorderUI } from './ui/recorder-ui.ts';
import { SideVUMeter } from './ui/side-vu.ts';
import { GrooveScope3D } from './ui/groove-scope-3d.ts';
import { OscilloscopePanel } from './ui/oscilloscope.ts';
import { DriveModal } from './ui/drive-modal.ts';
import { ALPHA_REST, alphaForRadius, grooveRadius, R_LEADIN, R_PROGRAM } from './dsp/constants.ts';
import { CoverArtData } from './dsp/cover-art.ts';
import { DiscSide, DiscSidesState, RecordCutData, TelemetryData } from './types/vinyl.ts';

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
  const bgAudio = !window.rp8000API ? new BackgroundAudioKeeper() : null;

  const syncBgPlayback = (playing: boolean) => {
    if (!bgAudio) return;
    if (playing) bgAudio.start();
    else bgAudio.pause();
    bgAudio.setPlaybackState(playing);
  };

  const ensureAudioAndMotor = async () => {
    await audio.ensureResumed();
  };

  const toggleStartStop = async () => {
    const nextMotor = !motorState;
    if (nextMotor) bgAudio?.start();
    await ensureAudioAndMotor();
    motorState = nextMotor;
    if (motorState) {
      audio.setPower(true);
    }
    audio.setMotor(motorState);
    syncBgPlayback(motorState);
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

  if (bgAudio) {
    const jumpTrackDelta = async (delta: number) => {
      const rec = audio.currentRecord;
      if (!rec || rec.tracks.length === 0) return;
      const theta = lastTel?.theta ?? 0;
      const curIdx = rec.tracks.findIndex((t) => theta >= t.theta0 - 0.5 && theta <= t.theta1 + 0.5);
      let targetIdx = 0;
      if (delta > 0) {
        targetIdx = curIdx >= 0 ? Math.min(rec.tracks.length - 1, curIdx + 1) : 0;
      } else if (curIdx > 0) {
        targetIdx = theta - rec.tracks[curIdx].theta0 < 6 ? curIdx - 1 : curIdx;
      }
      await ensureAudioAndMotor();
      audio.setPower(true);
      audio.setMotor(true);
      motorState = true;
      cueState = false;
      syncBgPlayback(true);
      const r = grooveRadius(rec.rTab, rec.tracks[targetIdx].theta0 + 0.05);
      audio.jumpToRadius(r);
    };
    bgAudio.bindActions({
      onPlay: () => {
        if (!motorState) void toggleStartStop();
      },
      onPause: () => {
        if (motorState) void toggleStartStop();
      },
      onPrevTrack: () => void jumpTrackDelta(-1),
      onNextTrack: () => void jumpTrackDelta(1),
    });
  }

  const syncVisStream = () => {
    audio.setVisStreamEnabled(groove3D.isOpen || osc.isOpen);
  };

  const groove3D = new GrooveScope3D(() => {
    recorderUI.setGroove3DVisual(false);
    syncVisStream();
  });

  const osc = new OscilloscopePanel(() => {
    recorderUI.setOscVisual(false);
    syncVisStream();
  });

  const driveModal = !window.rp8000API
    ? new DriveModal({
        onLoadSingleTrack: async (name, data) => {
          await ensureAudioAndMotor();
          await audio.loadAudioBuffer(data, name);
        },
        onLoadFolder: async (folderName, items) => {
          await ensureAudioAndMotor();
          await audio.loadVinylSide(folderName, items);
        },
      })
    : null;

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
    onLoadFolderClick: async () => {
      try {
        await ensureAudioAndMotor();
        if (window.rp8000API) {
          const folder = await window.rp8000API.openAudioFolder();
          if (folder && folder.files.length > 0) {
            const items = folder.files.map((f) => ({
              name: f.name,
              read: async () => (await window.rp8000API!.readAudioFile(f.filePath)).data,
            }));
            await audio.loadVinylSide(folder.folderName, items);
          }
        } else {
          const inp = document.createElement('input');
          inp.type = 'file';
          (inp as unknown as { webkitdirectory: boolean }).webkitdirectory = true;
          inp.multiple = true;
          inp.onchange = async () => {
            const raw = Array.from(inp.files || []).filter((f) => isSupportedAudioFile(f.name));
            if (raw.length === 0) return;
            raw.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
            const items = raw.map((f) => ({ name: f.name, read: () => f.arrayBuffer() }));
            await audio.loadVinylSide('Side A', items);
          };
          inp.click();
        }
      } catch (err) {
        console.error('Load folder failed:', err);
        deckControls.setCuttingStatus(`FOLDER ERR: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    onDriveClick: driveModal
      ? () => {
          void driveModal.open();
        }
      : undefined,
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
      groove3D.setDustLevel(drawer.cond.pureHiFi ? 0 : drawer.cond.dustCrackle);
    },
    onBypassToggle: () => {
      const next = !drawer.bypassAB;
      drawer.setBypassAB(next);
      recorderUI.setBypassVisual(next);
      audio.setBypassAB(next);
    },
    onGroove3DToggle: () => {
      groove3D.toggle();
      recorderUI.setGroove3DVisual(groove3D.isOpen);
      syncVisStream();
    },
    onOscToggle: () => {
      osc.toggle();
      recorderUI.setOscVisual(osc.isOpen);
      syncVisStream();
    },
    onKnockClick: () => {
      audio.bump(2.2);
    },
    onLabToggle: () => {
      drawer.toggle();
    },
    getAudioContext: () => audio.ctx,
  });

  // Main Stage, Deck Chassis, Side VU Meter, Side Track Strip & Floating Visualizers
  const stage = document.createElement('main');
  stage.className = 'stage';

  const stageRow = document.createElement('div');
  stageRow.className = 'stage-row';

  const deckEl = document.createElement('div');
  deckEl.className = 'rp8000-deck';

  const sideFlipBar = document.createElement('div');
  sideFlipBar.className = 'deck-side-flip';
  const sideABtn = document.createElement('button');
  sideABtn.className = 'side-pill-btn active';
  sideABtn.textContent = 'SIDE A';
  const flipIconBtn = document.createElement('button');
  flipIconBtn.className = 'side-flip-icon-btn';
  flipIconBtn.textContent = '⟳';
  flipIconBtn.title = 'Flip Vinyl Side A / B [F]';
  const sideBBtn = document.createElement('button');
  sideBBtn.className = 'side-pill-btn';
  sideBBtn.textContent = 'SIDE B';
  sideFlipBar.appendChild(sideABtn);
  sideFlipBar.appendChild(flipIconBtn);
  sideFlipBar.appendChild(sideBBtn);
  deckEl.appendChild(sideFlipBar);

  const canvas = document.createElement('canvas');
  canvas.className = 'deck-canvas';
  deckEl.appendChild(canvas);

  const sideVU = new SideVUMeter();

  const sideTracksStrip = document.createElement('div');
  sideTracksStrip.className = 'side-tracks-strip';
  let sideTrackButtons: { btn: HTMLButtonElement; theta0: number; theta1: number }[] = [];

  const visDock = document.createElement('div');
  visDock.className = 'vis-dock';
  visDock.appendChild(groove3D.el);
  visDock.appendChild(osc.el);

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
      groove3D.setCartridge(id);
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
      groove3D.setDustLevel(cond.pureHiFi ? 0 : cond.dustCrackle);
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

  stageRow.appendChild(deckEl);
  stageRow.appendChild(sideVU.el);
  stage.appendChild(stageRow);
  stage.appendChild(sideTracksStrip);
  shell.appendChild(recorderUI.topBar);
  shell.appendChild(stage);
  shell.appendChild(visDock);
  shell.appendChild(drawer.el);
  shell.appendChild(cuttingBanner);
  shell.appendChild(dropOverlay);
  shell.appendChild(recorderUI.modalBackdrop);
  if (driveModal) shell.appendChild(driveModal.backdrop);
  appRoot.appendChild(shell);

  let sidesState: DiscSidesState = {
    activeSide: 'A',
    hasSideB: false,
    isFlipping: false,
    sideATitle: '',
    sideBTitle: '',
    sideATrackCount: 0,
    sideBTrackCount: 0,
  };
  let flipPendingRecord: RecordCutData | null = null;
  let flipPendingCoverArt: CoverArtData | null = null;
  let flipAnimRunning = false;
  let flipShouldResumeMotor = false;
  let flipTargetSide: DiscSide = 'A';

  const finalizeFlippedRecord = (rec: RecordCutData, side: DiscSide, coverArt: CoverArtData | null) => {
    flipPendingRecord = null;
    flipPendingCoverArt = null;
    cuttingBanner.classList.remove('visible');
    deckControls.setCuttingStatus('');
    recorderUI.setTrackTitle(`${rec.title} (${Math.round(rec.durationSec)}s)`);
    renderer.setRecord(rec, deckControls.currentRpm, coverArt, side, true);
    rebuildSideTrackStrip(rec);

    const t0 = rec.tracks[0]?.theta0 ?? 0;
    const t1 = rec.tracks[0]?.theta1 ?? Math.max(t0 + 1, rec.thetaLock);
    for (let slot = 0; slot < 4; slot++) {
      const tr = rec.tracks[Math.min(slot, rec.tracks.length - 1)];
      const th = tr ? tr.theta0 + 0.05 : t0 + slot * 0.25 * (t1 - t0);
      deckControls.syncHotCuePad(slot, grooveRadius(rec.rTab, th));
    }

    if (flipShouldResumeMotor) {
      audio.setPower(true);
      audio.setMotor(true);
      motorState = true;
      cueState = false;
      syncBgPlayback(true);
    }
    bgAudio?.updateMetadata(rec.title, `Side ${side}`, coverArt);
    const startR = grooveRadius(rec.rTab, t0 + 0.05);
    audio.cueTo(alphaForRadius(startR));
  };

  const triggerFlip = async (targetSide: DiscSide) => {
    if (!sidesState.hasSideB || targetSide === sidesState.activeSide || flipAnimRunning) return;
    await ensureAudioAndMotor();
    flipTargetSide = targetSide;
    flipAnimRunning = true;
    flipPendingRecord = null;
    flipPendingCoverArt = null;
    flipShouldResumeMotor = true;

    sideABtn.classList.remove('prompt-flip');
    sideBBtn.classList.remove('prompt-flip');
    flipIconBtn.classList.add('flipping');

    // Lift & park tonearm cleanly off the disc while flipping vinyl
    audio.cueTo(ALPHA_REST);
    cueState = true;

    void audio.flipToSide(targetSide);

    renderer.startFlipAnimation(
      targetSide === 'B' ? 1 : -1,
      () => {
        if (flipPendingRecord) {
          renderer.setRecord(
            flipPendingRecord,
            deckControls.currentRpm,
            flipPendingCoverArt,
            flipTargetSide,
            true
          );
        } else {
          const prev = audio.getSidePreview(flipTargetSide);
          renderer.setLabelPreview(
            prev.title,
            deckControls.currentRpm,
            0,
            prev.coverArt,
            flipTargetSide,
            true
          );
        }
      },
      () => {
        flipAnimRunning = false;
        flipIconBtn.classList.remove('flipping');
        audio.setFlippingComplete();
        if (flipPendingRecord) {
          finalizeFlippedRecord(flipPendingRecord, flipTargetSide, flipPendingCoverArt);
        }
      },
      1150
    );
  };

  sideABtn.addEventListener('click', () => { void triggerFlip('A'); });
  sideBBtn.addEventListener('click', () => { void triggerFlip('B'); });
  flipIconBtn.addEventListener('click', () => {
    void triggerFlip(sidesState.activeSide === 'A' ? 'B' : 'A');
  });

  const rebuildSideTrackStrip = (rec: RecordCutData) => {
    sideTracksStrip.innerHTML = '';
    sideTrackButtons = [];
    if (rec.tracks.length <= 1 && !sidesState.hasSideB) {
      sideTracksStrip.classList.remove('visible');
      return;
    }
    sideTracksStrip.classList.add('visible');
    if (sidesState.hasSideB) {
      const chip = document.createElement('span');
      chip.className = 'side-badge-chip';
      chip.textContent = `SIDE ${sidesState.activeSide}`;
      sideTracksStrip.appendChild(chip);
    }
    rec.tracks.forEach((tr, idx) => {
      const b = document.createElement('button');
      b.className = 'side-track-btn';
      b.textContent = `${idx + 1}. ${tr.title || `Track ${idx + 1}`}`;
      b.addEventListener('click', async () => {
        await ensureAudioAndMotor();
        audio.setPower(true);
        audio.setMotor(true);
        motorState = true;
        cueState = false;
        const r = grooveRadius(rec.rTab, tr.theta0 + 0.05);
        audio.jumpToRadius(r);
      });
      sideTracksStrip.appendChild(b);
      sideTrackButtons.push({ btn: b, theta0: tr.theta0, theta1: tr.theta1 });
    });
  };

  // Wire audio callbacks
  audio.onLatheProgress = (ev) => {
    cuttingBanner.classList.add('visible');
    const txt = `Cutting Master Lacquer... ${Math.round(ev.pct)}% (${ev.stage})`;
    cutLabelEl.textContent = txt;
    cutFillEl.style.width = `${ev.pct}%`;
    deckControls.setCuttingStatus(`CUTTING ${Math.round(ev.pct)}%`);
  };

  audio.onSideProgress = (msg) => {
    recorderUI.setSideProgress(msg);
  };

  audio.onDiscSidesChanged = (st) => {
    sidesState = st;
    sideFlipBar.classList.toggle('visible', st.hasSideB);
    sideABtn.classList.toggle('active', st.activeSide === 'A');
    sideBBtn.classList.toggle('active', st.activeSide === 'B');
    sideABtn.title = `Side A (${st.sideATrackCount} tracks)`;
    sideBBtn.title = `Side B (${st.sideBTrackCount} tracks)`;
    if (st.hasSideB && audio.currentRecord) {
      rebuildSideTrackStrip(audio.currentRecord);
    }
  };

  audio.onFlipRecordCut = (rec, side, coverArt) => {
    flipPendingRecord = rec;
    flipPendingCoverArt = coverArt;
    if (renderer.hasPassedFlipMidpoint()) {
      renderer.setRecord(rec, deckControls.currentRpm, coverArt, side, true);
    } else if (!flipAnimRunning) {
      finalizeFlippedRecord(rec, side, coverArt);
    }
  };

  audio.onRecordCut = (rec, isUserTrack, coverArt) => {
    flipPendingRecord = null;
    flipPendingCoverArt = null;
    cuttingBanner.classList.remove('visible');
    deckControls.setCuttingStatus('');
    recorderUI.setTrackTitle(`${rec.title} (${Math.round(rec.durationSec)}s)`);
    renderer.setRecord(rec, deckControls.currentRpm, coverArt, audio.activeSide, audio.hasSideB);
    rebuildSideTrackStrip(rec);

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
      syncBgPlayback(true);
    }
    bgAudio?.updateMetadata(rec.title, `Side ${audio.activeSide}`, coverArt);
    audio.cueTo(alphaForRadius(startR));
  };

  audio.onSideReady = (rec) => {
    recorderUI.setTrackTitle(`${rec.title} (${rec.tracks.length} tracks • ${Math.round(rec.durationSec)}s)`);
    renderer.updateRecordVisuals(rec);
    rebuildSideTrackStrip(rec);
    bgAudio?.updateMetadata(rec.title, `Side ${audio.activeSide}`);
    // Re-map 4 Hot Cues across the first 4 tracks (or full side quarters)
    for (let slot = 0; slot < 4; slot++) {
      const tr = rec.tracks[Math.min(slot, rec.tracks.length - 1)];
      const th = tr
        ? tr.theta0 + 0.05
        : (rec.tracks[0]?.theta0 ?? 0) + slot * 0.25 * (rec.thetaLock - (rec.tracks[0]?.theta0 ?? 0));
      deckControls.syncHotCuePad(slot, grooveRadius(rec.rTab, th));
    }
  };

  audio.onLatheError = (msg) => {
    flipPendingRecord = null;
    flipPendingCoverArt = null;
    flipIconBtn.classList.remove('flipping');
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
    const prevMotor = motorState;
    lastTel = tel;
    motorState = tel.motor;
    cueState = tel.cueUp;
    if (prevMotor !== tel.motor && bgAudio) {
      if (tel.motor) bgAudio.start();
      else bgAudio.pause();
      bgAudio.setPlaybackState(tel.motor);
    }
    renderer.updateTelemetry(tel);
    deckControls.refreshVisuals(tel);
    recorderUI.updateTelemetry(tel);
    sideVU.updateTelemetry(tel);
    groove3D.updateTelemetry(tel);
    osc.updateTelemetry(tel);
    drawer.updateTelemetry(tel);

    if (sideTrackButtons.length > 1) {
      for (const item of sideTrackButtons) {
        const active = tel.theta >= item.theta0 - 0.5 && tel.theta <= item.theta1 + 0.5;
        item.btn.classList.toggle('active', active);
      }
    }

    if (sidesState.hasSideB && !flipAnimRunning) {
      const promptFlip = tel.inLockedGroove;
      sideBBtn.classList.toggle('prompt-flip', promptFlip && sidesState.activeSide === 'A');
      sideABtn.classList.toggle('prompt-flip', promptFlip && sidesState.activeSide === 'B');
    } else {
      sideABtn.classList.remove('prompt-flip');
      sideBBtn.classList.remove('prompt-flip');
    }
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
    const files = Array.from(ev.dataTransfer?.files || []).filter((f) => isSupportedAudioFile(f.name));
    if (files.length === 0) {
      if ((ev.dataTransfer?.files?.length ?? 0) > 0) {
        deckControls.setCuttingStatus('UNSUPPORTED FORMAT (USE WAV/FLAC/MP3/OGG)');
      }
      return;
    }
    try {
      if (files.length === 1) {
        const buf = await files[0].arrayBuffer();
        await audio.loadAudioBuffer(buf, files[0].name);
      } else {
        files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        const items = files.map((f) => ({ name: f.name, read: () => f.arrayBuffer() }));
        await audio.loadVinylSide('Dropped Side', items);
      }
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
    } else if (ev.code === 'KeyF' && !ev.ctrlKey && !ev.metaKey) {
      if (sidesState.hasSideB && !flipAnimRunning) {
        ev.preventDefault();
        await triggerFlip(sidesState.activeSide === 'A' ? 'B' : 'A');
      }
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
  groove3D.setDustLevel(drawer.cond.pureHiFi ? 0 : drawer.cond.dustCrackle);
  audio.cutDemoTrack();

  // 60 FPS WebGL2 + Side VU + 3D Groove Scope + Oscilloscope render loop
  const frame = (now: number) => {
    renderer.render(now);
    sideVU.draw();
    groove3D.draw();
    osc.draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Vinyl-Pro:', err);
});
