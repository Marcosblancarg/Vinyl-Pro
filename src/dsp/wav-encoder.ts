export type WavBitDepth = 24 | 32;

export interface WavProcessOptions {
  bitDepth: WavBitDepth;
  trimSilence: boolean;
  normalize: boolean;
}

export function trimAudioSilence(
  L: Float32Array,
  R: Float32Array,
  sampleRate: number,
  thresholdDb = -60
): { L: Float32Array; R: Float32Array } {
  const thresh = Math.pow(10, thresholdDb / 20);
  let start = 0;
  let end = L.length - 1;
  while (start < L.length && Math.abs(L[start]) < thresh && Math.abs(R[start]) < thresh) {
    start++;
  }
  while (end > start && Math.abs(L[end]) < thresh && Math.abs(R[end]) < thresh) {
    end--;
  }
  if (start >= end) {
    return { L: new Float32Array(L), R: new Float32Array(R) };
  }
  const pad = Math.min(start, Math.round(sampleRate * 0.005));
  const tailPad = Math.min(L.length - 1 - end, Math.round(sampleRate * 0.01));
  const i0 = start - pad;
  const i1 = end + tailPad + 1;
  const outL = L.slice(i0, i1);
  const outR = R.slice(i0, i1);
  const fadeSamples = Math.min(Math.round(sampleRate * 0.004), Math.floor(outL.length / 4));
  for (let i = 0; i < fadeSamples; i++) {
    const g = i / fadeSamples;
    outL[i] *= g;
    outR[i] *= g;
    outL[outL.length - 1 - i] *= g;
    outR[outR.length - 1 - i] *= g;
  }
  return { L: outL, R: outR };
}

export function normalizeStereo(
  L: Float32Array,
  R: Float32Array,
  targetDb = -0.5
): { L: Float32Array; R: Float32Array } {
  let peak = 0;
  for (let i = 0; i < L.length; i++) {
    const al = Math.abs(L[i]);
    const ar = Math.abs(R[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  if (peak < 1e-8) return { L: new Float32Array(L), R: new Float32Array(R) };
  const targetLin = Math.pow(10, targetDb / 20);
  const g = targetLin / peak;
  const outL = new Float32Array(L.length);
  const outR = new Float32Array(R.length);
  for (let i = 0; i < L.length; i++) {
    outL[i] = L[i] * g;
    outR[i] = R[i] * g;
  }
  return { L: outL, R: outR };
}

export function encodeWav(
  inL: Float32Array,
  inR: Float32Array,
  sampleRate: number,
  opts: WavProcessOptions
): Uint8Array {
  let L: Float32Array = inL;
  let R: Float32Array = inR;
  if (opts.trimSilence) {
    const trimmed = trimAudioSilence(L, R, sampleRate);
    L = trimmed.L;
    R = trimmed.R;
  }
  if (opts.normalize) {
    const norm = normalizeStereo(L, R, -0.5);
    L = norm.L;
    R = norm.R;
  }

  const numChannels = 2;
  const numFrames = L.length;
  const bytesPerSample = opts.bitDepth === 32 ? 4 : 3;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const headerSize = 44;
  const buffer = new ArrayBuffer(headerSize + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM / IEEE Float fmt chunk size
  view.setUint16(20, opts.bitDepth === 32 ? 3 : 1, true); // 3 = IEEE Float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, opts.bitDepth, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = headerSize;
  if (opts.bitDepth === 32) {
    for (let i = 0; i < numFrames; i++) {
      view.setFloat32(offset, L[i], true);
      view.setFloat32(offset + 4, R[i], true);
      offset += 8;
    }
  } else {
    const scale = 8388607; // 2^23 - 1
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < numFrames; i++) {
      const sl = Math.max(-1, Math.min(1, L[i]));
      const sr = Math.max(-1, Math.min(1, R[i]));
      const il = Math.round(sl * scale);
      const ir = Math.round(sr * scale);
      bytes[offset] = il & 0xff;
      bytes[offset + 1] = (il >> 8) & 0xff;
      bytes[offset + 2] = (il >> 16) & 0xff;
      bytes[offset + 3] = ir & 0xff;
      bytes[offset + 4] = (ir >> 8) & 0xff;
      bytes[offset + 5] = (ir >> 16) & 0xff;
      offset += 6;
    }
  }

  return new Uint8Array(buffer);
}
