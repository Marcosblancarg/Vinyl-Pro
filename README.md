# Vinyl-Pro v1.2.0

**Hi-Fi Physical Vinyl Turntable Emulator & Live Sampler** — an Electron, WebGL2, and `AudioWorklet` desktop & web instrument modeled after a **Reloop RP-8000** high-torque direct-drive turntable, now featuring a traditional dark lazur walnut plinth, full-side **Side A / Side B** 3D record flipping, a WebGL2 **3D Microscopic Groove Scope**, and a dedicated **Stereo VU Meter**.

Drop any audio file or full album folder (`WAV`, `FLAC`, `MP3`, `OGG`) onto the platter to cut a 45°/45° master lacquer in a background Web Worker, automatically press embedded album cover art onto the spinning center label, manipulate playback with a stepless continuous pitch fader and tactile slipmat scratch physics, audition 5 interchangeable cartridges and 4 phono stages, and capture lossless **24-bit PCM / 32-bit Float WAV** samples in real time.

![Vinyl-Pro v1.2.0 Turntable](docs/screenshot.jpg)

---

## Try Online (Web App)

Launch **Vinyl-Pro v1.2.0** directly in your desktop or mobile browser (with portrait layout and lock-screen background playback):

- **Live Web App:** https://vinyl-pro.marcosblanc.workers.dev

---

## What's New in v1.2.0

1. **Dark Lazur Walnut Wood Plinth:** Traditional dark walnut wood-grain plinth rendered procedurally in WebGL2 (`GLSL 300 es`) with satin lazur finish and warm bronze studio UI accents.
2. **Full-Album Folder Loading (`LOAD FOLDER` & Multi-File Drop):** Decodes and cuts Track 1 immediately for instant playback while encoding the rest of the side seamlessly in the background without audio interruption, with a clickable track strip to jump directly to any song on the record.
3. **Automatic Side A / Side B & 3D Record-Flipping Animation:** When an album or long mix exceeds one LP side's capacity, overflow tracks are automatically assigned to **Side B**. Press the top **`SIDE A` / `SIDE B`** hardware toggle (or **`F`**) to park the tonearm, watch the 12" vinyl lift off the felt slipmat and spindle in 3D WebGL2, flip in mid-air with dynamic lighting and shadow, and drop smoothly onto Track 1 of the opposite side.
4. **Dedicated Side Stereo VU Meter:** 26-segment calibrated stereo LED bar (`+3` to `-48 dB`) with peak hold mounted beside the deck on desktop and automatically switching to a horizontal meter below the platter on mobile portrait screens.
5. **Toggleable WebGL2 3D Microscopic Groove Scope (`3D GROOVE`):** Real-time raymarched 3D view of a single glossy black 45°/45° modulated vinyl groove with an upper-pivoted cartridge-colored cantilever and flathead-chisel diamond stylus. Supports **`STUDIO`** & monochrome **`SEM`** modes, interactive camera orbit/zoom, **`S` / `M` / `L`** size presets, and free drag resizing.
6. **Toggleable Stereo Oscilloscope (`OSC`):** Live studio oscilloscope with zero-crossing triggered **`L/R`** dual trace and **`X-Y`** stereo vectorscope modes.
7. **Portrait Mobile Web Interface & Background Audio:** Dedicated vertical smartphone layout below `860px` width with touch-friendly stacked controls, lock-screen MediaSession controls, and continuous background audio playback.

---

## Desktop Releases (Windows & macOS)

Pre-built v1.0.0 desktop installers are available in [**Releases**](https://github.com/Marcosblancarg/Vinyl-Pro/releases); v1.2.0 can be run directly online at https://vinyl-pro.marcosblanc.workers.dev or launched locally from source via `npm start` / `iniciar-vinyl-pro.bat`.

| Platform | Architecture | Package | Notes |
| :--- | :--- | :--- | :--- |
| **Windows** | x64 | `Vinyl-Pro-1.0.0-Portable.exe` | Standalone portable executable (~80 MB, v1.0.0 release) |
| **macOS** | Apple Silicon (`arm64`) | `Vinyl-Pro-1.0.0-arm64.dmg` | Drag `Vinyl-Pro.app` to Applications (~104 MB, v1.0.0 release) |

> **macOS Gatekeeper note:** Since the app is not notarized with a paid Apple Developer ID, if macOS says the app is damaged or from an unidentified developer, run once in Terminal:  
> `xattr -cr /Applications/Vinyl-Pro.app`

---

## Origin & Attribution (Derivative Work)

**Vinyl-Pro** is a derivative work based on the open-source physical vinyl simulation [**`rauchg/vinyl`**](https://github.com/rauchg/vinyl) by Guillermo Rauch (MIT License).

### Core Architectural Enhancements Over `rauchg/vinyl`
1. **Offline Hi-Fi Pre-Compiled Lathe Architecture:** Instead of running heavy 8× block-cache geometry dilations inside the real-time audio thread (which causes buffer underruns when scrubbing), the Lathe Web Worker pre-compiles the complete 12" spiral geometry, modulation map, RIAA round-trip, elliptical bass conditioning, curvature limiting, and inner-groove dispersion once per track or full side—yielding **< 2% AudioWorklet CPU** and **zero dropouts** when grabbing or dropping the tonearm anywhere on the record.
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

### WebGL2 Deck, Visualizers & Studio Lab
- **60 FPS WebGL2 Shader Renderer (`GLSL 300 es`):** Dark lazur wood plinth, cast-aluminum platter with 4 synchronized strobe dot rings, felt slipmat & spindle reveal during 3D **Side A / Side B** flips, anisotropic bowtie groove reflections driven by real track modulation, orientable needle spotlight LED, and articulated S-shaped Baerwald tonearm.
- **8 Backlit Performance Pads:** 4 Hot Cues (`Shift+Click` or `Right-Click` to re-store), `V.BRAKE`, `SPINBACK`, `SCRATCH+`, and `KNOCK [K]`.
- **Slide-Out Lab Drawer (`Tab`):** Cartridge selector, VTF (`0.5–4.5 g`), Anti-Skate (`0–4.0`), Capacitance (`100–500 pF`), real-time surface/noise sliders, Phono stage + Drive + `A/B Bypass`, and a live **Microscopic Groove Scope** cross-section view.
- **Floating Studio Analyzers (`3D GROOVE` & `OSC`):** Toggleable 3D raymarched groove & stylus viewer plus dual `L/R` & `X-Y` oscilloscope.

### Live Lossless Sample Recorder
- Captures the stereo post-preamp output directly from the `AudioWorklet` (`REC [R]`) with a blinking status LED, `MM:SS.ms` timer, and dedicated side stereo VU meter.
- Post-capture export modal with interactive waveform display, instant preview playback, **Trim Silence**, **Normalize (-0.5 dB)**, **24-bit PCM / 32-bit IEEE Float** selector, native Save dialog, and one-click **Quick Save** folder support.

---

## Keyboard & Mouse Shortcuts

| Input | Action |
| :--- | :--- |
| `Space` | Start / Stop platter motor |
| `R` | Start / Stop live sample recording |
| `L` | Lift / Lower tonearm cueing lever |
| `K` | Knock table (excites plinth resonance & groove jump at low VTF) |
| `F` | Flip Vinyl between **Side A** and **Side B** (when overflow side exists) |
| `Tab` | Open / Close **Studio & Physics Lab** drawer |
| `1` – `4` | Jump to Hot Cue pads 1–4 with needle drop |
| **Drag Tonearm / Headshell** | Pick up and move stylus anywhere across the record |
| **Double-Click Vinyl** | Auto-cue and drop needle at that exact groove radius |
| **Drag Vinyl / Platter Rim** | Bidirectional slipmat scratch / platter rim pitch nudge |
| **Shift + Drag / Wheel on Fader** | `0.01%` micro-fine continuous pitch adjustment (`Double-Click` resets to `0.00%`) |

---

## Tech Stack & Architecture

- **Desktop & Web Delivery:** Electron + IPC (`electron/main.ts`, `electron/preload.ts`) and browser Web App (`dist/`)
- **Frontend & Build:** Vite + TypeScript + `esbuild` (`scripts/build-electron.mjs`) + `electron-builder`
- **Graphics:** WebGL2 + GLSL 300 es (`src/render/shaders.ts`, `src/render/groove-3d-shader.ts`, `src/render/deck-renderer.ts`, `src/render/label-canvas.ts`)
- **DSP & Threading:**
  - `src/workers/lathe.worker.ts` — Dedicated Web Worker for offline lacquer cutting & Hi-Fi RIAA pre-compilation
  - `src/audio/turntable.worklet.ts` — Dedicated `AudioWorkletProcessor` (zero heap allocations inside `process()`)
  - `src/audio/background-audio.ts` — Mobile background audio keep-alive & MediaSession lock-screen integration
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

# 3. Run desktop app in development mode (Vite HMR + Electron)
npm run dev

# 4. Run web edition locally
npm run dev:web

# 5. Production build (Worklet bundle + Electron CJS + TypeScript + Vite)
npm run build

# 6. Launch production desktop build
npm start

# 7. Build standalone Windows Portable .exe (output in release/)
npm run dist:win
```

---

## License

Licensed under the **MIT License** — see [LICENSE](LICENSE) for full details and original attribution to [`rauchg/vinyl`](https://github.com/rauchg/vinyl).
