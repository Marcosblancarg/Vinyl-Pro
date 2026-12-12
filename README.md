# Vinyl-Pro

**Hi-Fi Physical Vinyl Turntable Emulator & Live Sampler** — an Electron, WebGL2, and `AudioWorklet` desktop instrument modeled after a **Reloop RP-8000** high-torque direct-drive turntable.

Drop any audio file (`WAV`, `FLAC`, `MP3`, `OGG`) onto the platter to cut a 45°/45° master lacquer in a background Web Worker, automatically press embedded album cover art onto the spinning center label, manipulate playback with a stepless continuous pitch fader and tactile slipmat scratch physics, audition 5 interchangeable cartridges and 4 phono stages, and capture lossless **24-bit PCM / 32-bit Float WAV** samples in real time.

![Vinyl-Pro Desktop Turntable](docs/screenshot.png)

---

## Download (Windows & macOS)

Pre-built binaries are available in the [**Releases**](https://github.com/Marcosblancarg/Vinyl-Pro/releases) section of this repository:

| Platform | Architecture | Package | Notes |
| :--- | :--- | :--- | :--- |
| **Windows** | x64 | `Vinyl-Pro-1.0.0-Portable.exe` | Standalone portable executable (~80 MB, no installer required) |
| **macOS** | Apple Silicon (`arm64`) | `Vinyl-Pro-1.0.0-arm64.dmg` | Drag `Vinyl-Pro.app` to Applications (~104 MB) |

> **macOS Gatekeeper note:** Since the app is not notarized with a paid Apple Developer ID, if macOS says the app is damaged or from an unidentified developer, run once in Terminal:  
> `xattr -cr /Applications/Vinyl-Pro.app`

---

## Origin & Attribution (Derivative Work)

**Vinyl-Pro** is a derivative work based on the open-source physical vinyl simulation [**`rauchg/vinyl`**](https://github.com/rauchg/vinyl) by Guillermo Rauch (MIT License).

### What Vinyl-Pro Expands Upon `rauchg/vinyl`
1. **Offline Hi-Fi Pre-Compiled Lathe Architecture:** Instead of running heavy 8× block-cache geometry dilations inside the real-time audio thread (which causes buffer underruns when scrubbing), the Lathe Web Worker pre-compiles the complete 12" spiral geometry, modulation map, RIAA round-trip, elliptical bass conditioning, curvature limiting, and inner-groove dispersion once per track—yielding **< 2% AudioWorklet CPU** and **zero dropouts** when grabbing or dropping the tonearm anywhere on the record.
2. **`HI-FI PURE` Mode (No Clicks by Default):** Dedicated master toggle in the top studio bar and Lab drawer that bypasses 100% of surface clicks, crackle, hiss, hum, rumble, and wow for pure audiophile playback, or re-enables real-time procedural wear on demand without re-cutting.
3. **Reloop RP-8000 DJ Hardware & Slipmat Physics:** Two-body direct-drive platter + slipmat coupling, rotary **Torque** and **Brake** knobs, dual **Start/Stop** buttons, **33⅓ / 45 / 78 RPM**, **Reverse**, **Spin-Back**, **Quartz Lock**, selectable fader ranges (`±8%`, `±16%`, `±50%`), and a stepless continuous pitch fader with `0.01%` micro-fine control.
4. **5 Interchangeable Cartridges & 4 Phono Stages:** `DJ High-Output Concorde` (default), `AT-VM95C` (Blue), `AT-VM95E` (Green), `AT-VMN95SH` (Brown Shibata), and `Worn / Damaged Stylus` with adjustable load capacitance (`100–500 pF`), VTF, Anti-Skate, crosstalk, and 4 phono preamps (`Clean Reference RIAA`, `DJ / Internal`, `Warm Tube`, `Raw Phono`) plus instant **A/B Digital Bypass**.
5. **Embedded Cover Art on Center Label:** Automatically extracts embedded artwork from `MP3` (`ID3v2.2 PIC` / `ID3v2.3` / `ID3v2.4 APIC`), `FLAC` (`METADATA_BLOCK_PICTURE`), `OGG` (Vorbis/Opus comments), and `WAV` (`ID3 ` chunk) and prints it onto the rotating WebGL2 center label.
6. **Native Desktop App & Live WAV Sampler:** Packaged with Electron, native file open/save dialogs, quick-save folder support, waveform preview, silence trimming, `-0.5 dB` normalization, and **24-bit PCM / 32-bit IEEE Float WAV** export.

---

## Features

### Audio & Physics Engine
- **45°/45° Master Lacquer Lathe (`Web Worker`):** Subsonic filtering, elliptical bass monoing, acceleration/curvature de-esser, RIAA time constants (`3180 µs / 318 µs / 75 µs`), variable-pitch 12" spiral (`R_LEADIN` to `R_LOCK`), locked groove, and modulation density texture (`makeVis`).
- **Real-Time Procedural Surface & Noise Engine:** Toggleable via `HI-FI PURE` or customized live with presets (`Mint`, `VG+`, `Crate Digging`, `Thrift Store`) and sliders for `Surface Hiss`, `Dust & Crackle`, `Radial Scratches` (+ `+ SCRATCH` trigger), `Disc Warp`, `Off-Center Wow`, `Groove Echo`, `Motor Rumble`, and `50/60 Hz Mains Hum` with `Ground Lift`.
- **Direct-Drive & Slipmat Scratching:** Grab the vinyl to scratch forward/backward against slipmat friction while the aluminum platter spins underneath, or nudge the strobed platter rim for beatmatching.

### Reloop RP-8000 WebGL2 Deck & Studio Lab
- **60 FPS WebGL2 Shader Renderer (`GLSL 300 es`):** Brushed anodized chassis, cast-aluminum platter with 4 synchronized strobe dot rings, anisotropic bowtie groove reflections driven by real track modulation, orientable needle spotlight LED, and articulated S-shaped Baerwald tonearm with cartridge-specific geometry.
- **8 Backlit Performance Pads:** 4 Hot Cues (auto-mapped to `0% / 25% / 50% / 75%` of the track; `Shift+Click` or `Right-Click` to re-store), `V.BRAKE`, `SPINBACK`, `SCRATCH+`, and `KNOCK [K]`.
- **Slide-Out Lab Drawer (`Tab`):** Cartridge selector, VTF (`0.5–4.5 g`), Anti-Skate (`0–4.0`), Capacitance (`100–500 pF`), real-time surface/noise sliders, Phono stage + Drive + `A/B Bypass`, and a live **Microscopic Groove Scope** cross-section view.

### Live Lossless Sample Recorder
- Captures the stereo post-preamp output directly from the `AudioWorklet` (`REC / SAMPLE [R]`) with a blinking status LED, `MM:SS.ms` timer, and stereo VU meter.
- Post-capture export modal with interactive waveform display, instant preview playback, **Trim Silence**, **Normalize (-0.5 dB)**, **24-bit PCM / 32-bit IEEE Float** selector, native Save dialog, and one-click **Quick Save** folder support.

---

## Keyboard & Mouse Shortcuts

| Input | Action |
| :--- | :--- |
| `Space` | Start / Stop platter motor |
| `R` | Start / Stop live sample recording |
| `L` | Lift / Lower tonearm cueing lever |
| `K` | Knock table (excites plinth resonance & groove jump at low VTF) |
| `Tab` | Open / Close **Studio & Physics Lab** drawer |
| `1` – `4` | Jump to Hot Cue pads 1–4 with needle drop |
| **Drag Tonearm / Headshell** | Pick up and move stylus anywhere across the record |
| **Double-Click Vinyl** | Auto-cue and drop needle at that exact groove radius |
| **Drag Vinyl / Platter Rim** | Bidirectional slipmat scratch / platter rim pitch nudge |
| **Shift + Drag / Wheel on Fader** | `0.01%` micro-fine continuous pitch adjustment (`Double-Click` resets to `0.00%`) |

---

## Tech Stack & Architecture

- **Desktop Shell:** Electron + IPC (`electron/main.ts`, `electron/preload.ts`)
- **Frontend & Build:** Vite + TypeScript + `esbuild` (`scripts/build-electron.mjs`) + `electron-builder`
- **Graphics:** WebGL2 + GLSL 300 es (`src/render/shaders.ts`, `src/render/deck-renderer.ts`, `src/render/label-canvas.ts`)
- **DSP & Threading:**
  - `src/workers/lathe.worker.ts` — Dedicated Web Worker for offline lacquer cutting & Hi-Fi RIAA pre-compilation
  - `src/audio/turntable.worklet.ts` — Dedicated `AudioWorkletProcessor` (zero heap allocations inside `process()`)
  - `src/dsp/cover-art.ts` — Zero-dependency binary parser for `ID3v2`, `FLAC`, `OGG`, and `WAV` embedded artwork
  - `src/dsp/wav-encoder.ts` — Lossless 24-bit PCM and 32-bit IEEE Float WAV encoder

---

## Development & Building from Source

Requires **Node.js 20+** and **npm**.

```bash
# 1. Install dependencies
npm install

# 2. Run DSP, physics, cover-art & WAV unit tests
npm run test:physics

# 3. Run in development mode (Vite HMR + Electron)
npm run dev

# 4. Production build (Worklet bundle + Electron CJS + TypeScript + Vite)
npm run build

# 5. Launch production desktop build
npm start

# 6. Build standalone Windows Portable .exe (output in release/)
npm run dist:win
```

---

## License

Licensed under the **MIT License** — see [LICENSE](LICENSE) for full details and original attribution to [`rauchg/vinyl`](https://github.com/rauchg/vinyl).
