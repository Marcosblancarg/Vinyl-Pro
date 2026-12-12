import { TAU } from './constants.ts';

// Generates a ~28-second musical stereo master track (96 BPM soul/dub Rhodes chords,
// tight sub-bass, stereo hi-hat/rim percussion, and bright brass harmonics) to test the lathe immediately.
export function generateSynthDemo(fs = 48000): { L: Float32Array; R: Float32Array; fs: number; title: string } {
  const bpm = 96;
  const beatSec = 60 / bpm;
  const bars = 11;
  const totalSec = bars * 4 * beatSec; // ~27.5 s
  const n = Math.floor(totalSec * fs);
  const L = new Float32Array(n);
  const R = new Float32Array(n);

  // Progression: Cm9 -> Fm9 -> Abmaj7 -> G7alt
  const chords = [
    [130.81, 155.56, 196.0, 233.08, 293.66],
    [174.61, 207.65, 261.63, 311.13, 392.0],
    [207.65, 261.63, 311.13, 392.0, 466.16],
    [196.0, 246.94, 293.66, 349.23, 415.3],
  ];
  const bassNotes = [65.41, 87.31, 103.83, 98.0];

  let rngState = 0x51a7b3c9;
  const rand = (): number => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296 - 0.5;
  };

  let hpHat1 = 0;
  let hpHat2 = 0;
  let hpSnare = 0;

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const beat = t / beatSec;
    const bar = Math.floor(beat / 4);
    const barBeat = beat - bar * 4;
    const chordIdx = bar % chords.length;
    const chord = chords[chordIdx];
    const bassFreq = bassNotes[chordIdx];

    // Warm Rhodes electric piano (pan voices slightly L/R)
    const chordEnv = Math.exp(-barBeat * 0.68) * (1 - Math.exp(-barBeat * 28));
    let epL = 0;
    let epR = 0;
    for (let v = 0; v < chord.length; v++) {
      const f = chord[v];
      const trem = 1 + 0.08 * Math.sin(TAU * 4.2 * t + v);
      const bell = Math.exp(-barBeat * 6.5) * 0.35 * Math.sin(TAU * f * 4 * t);
      const tone = (Math.sin(TAU * f * t) + 0.22 * Math.sin(TAU * f * 2 * t) + bell) * trem;
      const pan = 0.25 + (v / (chord.length - 1)) * 0.5;
      epL += tone * (1 - pan) * 0.16;
      epR += tone * pan * 0.16;
    }
    epL *= chordEnv;
    epR *= chordEnv;

    // Deep punchy bassline (syncopated on beats 0, 1.5, 2.5)
    const subPhase = barBeat < 1.5 ? barBeat : barBeat < 2.5 ? barBeat - 1.5 : barBeat - 2.5;
    const bassF = barBeat >= 2.5 ? bassFreq * 1.5 : bassFreq;
    const bassEnv = Math.exp(-subPhase * 3.1) * (1 - Math.exp(-subPhase * 65));
    const bass =
      (Math.sin(TAU * bassF * t) + 0.28 * Math.sin(TAU * bassF * 2 * t)) * bassEnv * 0.28;

    // Kick drum on 0 and 2 (and syncopated 2.75 every 2 bars)
    let kick = 0;
    const kBeat = barBeat < 2 ? barBeat : barBeat - 2;
    if (kBeat < 0.45) {
      const kt = kBeat * beatSec;
      const kf = 46 + 110 * Math.exp(-kt * 42);
      kick = Math.sin(TAU * kf * kt) * Math.exp(-kt * 13) * 0.48;
    }

    // Snare / Rimshot on beats 1 and 3
    let snareL = 0;
    let snareR = 0;
    const sBeat = barBeat >= 1 && barBeat < 2.5 ? barBeat - 1 : barBeat >= 3 ? barBeat - 3 : 99;
    const white = rand() * 2;
    hpSnare += 0.28 * (white - hpSnare);
    const snareNoise = white - hpSnare;
    if (sBeat < 0.35) {
      const st = sBeat * beatSec;
      const body = Math.sin(TAU * 188 * st) * Math.exp(-st * 26);
      const snap = snareNoise * Math.exp(-st * 19);
      snareL = (body * 0.24 + snap * 0.26) * 0.92;
      snareR = (body * 0.24 + snap * 0.26) * 1.04;
    }

    // Crisp 16th hi-hats (tests sibilance, tracing distortion, and cartridge high-end)
    const sixteenth = (beat * 4) % 1;
    const hatStep = Math.floor(beat * 4) % 4;
    const hatAccent = hatStep === 2 ? 1.0 : hatStep === 0 ? 0.65 : 0.4;
    const ht = (sixteenth * beatSec) / 4;
    hpHat1 += 0.65 * (white - hpHat1);
    const hpf1 = white - hpHat1;
    hpHat2 += 0.65 * (hpf1 - hpHat2);
    const hatAir = hpf1 - hpHat2;
    const hatEnv = Math.exp(-ht * (hatStep === 2 ? 32 : 70)) * hatAccent;
    const hatSig = hatAir * hatEnv * 0.22;

    // Gentle fade in/out so there are no clicks at track boundaries
    const fadeIn = Math.min(1, t / 0.08);
    const fadeOut = Math.min(1, Math.max(0, (totalSec - t) / 0.35));
    const masterEnv = fadeIn * fadeOut;

    L[i] = Math.tanh((epL + bass + kick + snareL + hatSig * 1.15) * masterEnv);
    R[i] = Math.tanh((epR + bass + kick + snareR + hatSig * 0.78) * masterEnv);
  }

  return { L, R, fs, title: 'Vinyl-Pro Test Pressing (Dub 96 BPM)' };
}
