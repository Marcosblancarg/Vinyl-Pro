export type CartridgeId =
  | 'concorde_dj'
  | 'at_vm95c'
  | 'at_vm95e'
  | 'at_vmn95sh'
  | 'worn_stylus';

export type PreampId =
  | 'clean_riaa'
  | 'dj_internal'
  | 'warm_tube'
  | 'raw_phono';

export type PitchRange = 8 | 16 | 50;

export type TurntableRpm = 33.333333333333336 | 45 | 78;

export type ConditionPresetId = 'mint' | 'vg_plus' | 'crate_digging' | 'thrift_store';

export interface CartridgeSpec {
  id: CartridgeId;
  name: string;
  shortName: string;
  color: string;
  tipShape: string;
  description: string;
  scan: number;       // radius along groove (m)
  bear: number;       // radius along wall (m)
  seat: number;       // radius seen from front (m)
  mt: number;         // effective tip mass (kg)
  kc: number;         // cantilever compliance stiffness (N/m)
  k1: number;         // elastomer Zener stiffness (N/m)
  c1: number;         // elastomer damping (N*s/m)
  c0: number;         // dashpot damping (N*s/m)
  mu: number;         // vinyl-diamond friction
  hc: number;         // contact damping (s/m)
  azimuthDeg: number; // zenith/azimuth error (deg)
  Lc: number;         // coil inductance (H)
  Rc: number;         // coil resistance (ohm)
  Rl: number;         // preamp load resistance (ohm)
  outputMv: number;   // rated output at 5 cm/s (mV)
  vtfIdeal: number;   // recommended VTF (g)
  crosstalkDb: number;// channel separation (dB)
}

export interface SurfaceCondition {
  pureHiFi: boolean;         // Master Hi-Fi switch: disables 100% of clicks, cracks, hiss, hum, rumble & wow
  surfaceHiss: number;       // 0..3 (1 = normal vinyl)
  dustCrackle: number;       // 0..3
  scratchesCount: number;    // 0..16 active radial scratches
  scratchesSeverity: number; // 0..2.5
  warpMm: number;            // 0..2.5 mm rim amplitude
  offCenterMm: number;       // 0..1.5 mm spindle eccentricity
  grooveEcho: number;        // 0..2.5 print-through
  motorRumble: number;       // 0..3.0
  mainsHumLevel: number;     // 0..2.0
  mainsHumHz: 50 | 60;
  groundLift: boolean;
}

export interface ScratchMark {
  r0: number;
  r1: number;
  phi0: number;
  phi1: number;
  depth: number;
  width: number;
}

export type DiscSide = 'A' | 'B';

export interface DiscSidesState {
  activeSide: DiscSide;
  hasSideB: boolean;
  isFlipping: boolean;
  sideATitle: string;
  sideBTitle: string;
  sideATrackCount: number;
  sideBTrackCount: number;
}

export interface RecordCutData {
  fs: number;
  spr: number;
  n: number;
  vinylL: Float32Array;
  vinylR: Float32Array;
  refL: Float32Array;
  refR: Float32Array;
  rTab: Float64Array;
  thetaEnd: number;
  thetaLock: number;
  W: number;
  Vfs: number;
  deEssDb: number;
  truncated: boolean;
  completeTrackCount?: number;
  tracks: { title: string; theta0: number; theta1: number }[];
  vis: {
    data: Uint8Array;
    cols: number;
    rows: number;
  };
  title: string;
  durationSec: number;
}

export interface MicroscopeSnapshot {
  xg: number;
  hc: number;
  din: number;
  dout: number;
  nIn: number;
  nOut: number;
  seatR: number;
  scanR: number;
  grooveW: number;
  mistracking: boolean;
  vg: number;
  pinchLift: number;
  neighbors: Float32Array; // 5 grooves * 120 samples * 2 walls
}

export interface TelemetryData {
  thp: number;         // disc angle (rad)
  wp: number;          // disc angular velocity (rad/s)
  thPlatter: number;   // platter angle (rad)
  wPlatter: number;    // platter angular velocity (rad/s)
  al: number;          // tonearm swing angle (rad)
  zb: number;          // vertical arm height (m)
  ze: number;          // vertical tip deflection (m)
  xi: number;          // lateral tip deflection (m)
  cueUp: boolean;
  motor: boolean;
  power: boolean;
  reverse: boolean;
  hand: boolean;
  auto: number;
  theta: number;       // groove unwrapped angle
  r: number;           // stylus radius from spindle (m)
  err: number;           // tracking error projection
  vg: number;          // groove linear velocity (m/s)
  hc: number;          // tip height above groove floor
  xg: number;          // tip lateral offset in groove
  nIn: number;         // inner wall contact force (N)
  nOut: number;        // outer wall contact force (N)
  loss: number;        // fraction of samples with contact loss
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
  load: number;        // DSP CPU fraction
  recSeq: number;
  effectiveRpm: number;
  effectivePitchPct: number;
  inProgram: boolean;
  inLockedGroove: boolean;
  microscope?: MicroscopeSnapshot;
  waveL?: Float32Array;
  waveR?: Float32Array;
}
