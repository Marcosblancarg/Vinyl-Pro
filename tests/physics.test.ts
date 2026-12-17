import assert from 'node:assert/strict';
import { cutRecord, splitTrackDurationsForSideA } from '../src/dsp/cut.ts';
import { Engine } from '../src/dsp/engine.ts';
import { ALPHA_REST, alphaForRadius, grooveRadius, TAU } from '../src/dsp/constants.ts';
import { generateSynthDemo } from '../src/dsp/synth-demo.ts';
import { encodeWav } from '../src/dsp/wav-encoder.ts';
import { CARTRIDGE_LIST } from '../src/dsp/cartridges.ts';
import { PreampId } from '../src/types/vinyl.ts';
import { extractCoverArt } from '../src/dsp/cover-art.ts';

function rms(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, buf.length));
}

console.log('[Test 1] Synthesizing demo track and compiling Hi-Fi vinyl master...');
const fs = 48000;
const demo = generateSynthDemo(fs);
const rec = cutRecord([{ L: demo.L.slice(0, fs * 10), R: demo.R.slice(0, fs * 10), title: 'Test Cut' }], fs);
assert.ok(rec.n > fs * 10, 'Cut sample count includes lead-in/out');
assert.ok(rec.vinylL.length === rec.n && rec.vinylR.length === rec.n, 'Pre-compiled Hi-Fi vinyl master buffers');
assert.ok(rec.rTab[0] > 0.148 && rec.rTab[rec.rTab.length - 1] < 0.055, 'Spiral spans lead-in to locked groove');
assert.equal(rec.vis.cols, 512, 'Visual modulation map generated');

console.log('[Test 2] Testing HI-FI PURE mode: zero mistracking, zero clicks, zero noise when stopped...');
const eng = new Engine(fs);
eng.setRecord(rec);
eng.setPower(true);
eng.setMotor(true);
eng.wp = eng.wSet;
eng.wPlatter = eng.wSet;
eng.cueTo(alphaForRadius(grooveRadius(rec.rTab, rec.tracks[0].theta0 + 0.1)));

const outL = new Float32Array(768);
const outR = new Float32Array(768);
let maxLoss = 0;
let sumRms = 0;
for (let i = 0; i < 200; i++) {
  eng.process(outL, outR, 768);
  const tel = eng.telemetry(0, 1, false);
  if (tel.loss > maxLoss) maxLoss = tel.loss;
  if (i > 40) sumRms += rms(outL);
}
assert.equal(maxLoss, 0, `Expected 0 mistracking in HI-FI PURE mode, got maxLoss=${maxLoss}`);
assert.ok(sumRms / 160 > 0.04, `Expected healthy Hi-Fi vinyl playback level, got ${sumRms / 160}`);

// Disable HI-FI PURE and verify velocity-dependent procedural wear vanishes when platter stops
eng.updateSurfaceCondition({
  pureHiFi: false,
  surfaceHiss: 2.0,
  dustCrackle: 2.0,
  mainsHumLevel: 0,
  motorRumble: 0,
});
eng.setMotor(false);
eng.wp = 0;
eng.wPlatter = 0;
eng.s[28] = 0;
const stoppedL = new Float32Array(4096);
const stoppedR = new Float32Array(4096);
for (let i = 0; i < 6; i++) eng.process(stoppedL, stoppedR, 4096);
const stoppedRms = rms(stoppedL);
assert.ok(stoppedRms < 0.002, `Procedural surface noise must vanish when platter stops, got ${stoppedRms}`);

console.log('[Test 3] Testing continuous pitch fader, reverse mode, and slipmat scratch...');
eng.updateSurfaceCondition({ pureHiFi: true });
eng.setMotor(true);
eng.setPitchPercent(12.5);
for (let i = 0; i < 40; i++) eng.process(stoppedL, stoppedR, 2048);
assert.ok(eng.wp > eng.wSet * 0.96, 'Platter reached +12.5% continuous pitch');
eng.setReverse(true);
for (let i = 0; i < 60; i++) eng.process(stoppedL, stoppedR, 2048);
assert.ok(eng.wp < -1.0, `Reverse mode spun disc backwards, wp=${eng.wp}`);
eng.setReverse(false);
eng.setPitchPercent(0);
eng.wp = eng.wSet;
eng.wPlatter = eng.wSet;

console.log('[Test 4] Testing radial scratch & Add Scratch without re-cutting...');
const mark = eng.addScratchAtCurrentOrRandom();
assert.ok(mark.r1 > mark.r0, 'Added radial scratch with valid radial span');
eng.updateSurfaceCondition({ pureHiFi: true });

console.log('[Test 5] Testing all 5 cartridges and 4 phono preamps...');
for (const c of CARTRIDGE_LIST) {
  eng.setCartridge(c.id);
  eng.setVtf(c.vtfIdeal);
  eng.process(stoppedL, stoppedR, 2048);
  assert.ok(Number.isFinite(stoppedL[0]) && Number.isFinite(stoppedR[0]), `Cartridge ${c.id} finite output`);
}
const preamps: PreampId[] = ['clean_riaa', 'dj_internal', 'warm_tube', 'raw_phono'];
for (const pid of preamps) {
  eng.setPreamp(pid);
  eng.process(stoppedL, stoppedR, 2048);
  assert.ok(Number.isFinite(stoppedL[0]) && Number.isFinite(stoppedR[0]), `Preamp ${pid} finite output`);
}

console.log('[Test 6] Testing A/B Bypass & Knock Table...');
eng.setPreamp('clean_riaa');
eng.setCartridge('concorde_dj');
eng.setVtf(3.0);
eng.cueTo(alphaForRadius(grooveRadius(rec.rTab, rec.tracks[0].theta0 + 0.5)));
eng.bypassAB = true;
for (let i = 0; i < 16; i++) eng.process(stoppedL, stoppedR, 4096);
assert.ok(rms(stoppedL) > 0.01, `A/B bypass outputs original digital signal, got ${rms(stoppedL)}`);
eng.bypassAB = false;
eng.bump(3.0);
eng.process(stoppedL, stoppedR, 4096);
assert.ok(Number.isFinite(eng.al), 'Knock table remains numerically stable');

console.log('[Test 7] Testing WAV 24-bit PCM and 32-bit IEEE Float encoding...');
const testBufL = new Float32Array(2400);
const testBufR = new Float32Array(2400);
for (let i = 0; i < testBufL.length; i++) {
  testBufL[i] = 0.5 * Math.sin((TAU * 440 * i) / fs);
  testBufR[i] = 0.5 * Math.cos((TAU * 440 * i) / fs);
}
const wav24 = encodeWav(testBufL, testBufR, fs, { bitDepth: 24, trimSilence: false, normalize: true });
assert.equal(String.fromCharCode(...wav24.slice(0, 4)), 'RIFF');
assert.equal(String.fromCharCode(...wav24.slice(8, 12)), 'WAVE');
assert.equal(wav24.length, 44 + 2400 * 2 * 3);

const wav32 = encodeWav(testBufL, testBufR, fs, { bitDepth: 32, trimSilence: true, normalize: false });
assert.equal(new DataView(wav32.buffer).getUint16(20, true), 3, '32-bit WAV format code 3 (IEEE Float)');
assert.equal(new DataView(wav32.buffer).getUint16(34, true), 32, '32-bit WAV bit depth');

console.log('[Test 8] Testing hot-swap to a 44.1 kHz uploaded track while playing...');
const fs44 = 44100;
const song44L = new Float32Array(fs44 * 4);
const song44R = new Float32Array(fs44 * 4);
for (let i = 0; i < song44L.length; i++) {
  song44L[i] = 0.65 * Math.sin((TAU * 220 * i) / fs44) + 0.25 * Math.sin((TAU * 880 * i) / fs44);
  song44R[i] = 0.65 * Math.sin((TAU * 330 * i) / fs44) + 0.25 * Math.sin((TAU * 660 * i) / fs44);
}
const rec44 = cutRecord([{ L: song44L, R: song44R, title: 'Uploaded 44.1kHz' }], fs44);
assert.equal(rec44.fs, 44100, 'Lathe supports native 44.1 kHz sample rate');

eng.setPower(true);
eng.setMotor(true);
eng.setRecord(rec44);
const startTheta = (rec44.tracks[0]?.theta0 ?? 0) + 0.5;
const startR = grooveRadius(rec44.rTab, startTheta);
eng.cueTo(alphaForRadius(startR));
const swapL = new Float32Array(4096);
const swapR = new Float32Array(4096);
let swapRms = 0;
for (let b = 0; b < 24; b++) {
  eng.process(swapL, swapR, 4096);
  if (b >= 14) swapRms = Math.max(swapRms, rms(swapL));
}
assert.ok(swapRms > 0.05, `Hot-swapped 44.1 kHz track must play Hi-Fi audio, got rms=${swapRms}`);

console.log('[Test 9] Testing startup cue-while-stopped -> Play, and instant manual hand needle drop...');
const eng9 = new Engine(fs);
const fullDemoRec = cutRecord([{ L: demo.L.slice(0, fs * 12), R: demo.R.slice(0, fs * 12), title: 'Startup Flow' }], fs);
eng9.setRecord(fullDemoRec);
const demoStartR = grooveRadius(fullDemoRec.rTab, (fullDemoRec.tracks[0]?.theta0 ?? 0) + 0.05);
eng9.cueTo(alphaForRadius(demoStartR));
const buf9L = new Float32Array(4096);
const buf9R = new Float32Array(4096);
for (let b = 0; b < 18; b++) eng9.process(buf9L, buf9R, 4096);
assert.ok(eng9.tel.r < 0.148, `Needle must stay on vinyl while stopped, got r=${eng9.tel.r}`);
assert.equal(eng9.cueUp, false, 'Cue lowered onto stopped record');
eng9.setMotor(true);
let playRms = 0;
for (let b = 0; b < 20; b++) {
  eng9.process(buf9L, buf9R, 4096);
  if (b >= 8) playRms = Math.max(playRms, rms(buf9L));
}
assert.ok(playRms > 0.04, `Pressing Play after resting on stopped disc must play music, got rms=${playRms}`);
assert.equal(eng9.blown, 0, 'No numerical blowup during startup play');

// Simulate grabbing tonearm with mouse and moving across multiple radii without glitches
for (const offsetRad of [5.5, 11.2, 2.4]) {
  const targetR = grooveRadius(fullDemoRec.rTab, (fullDemoRec.tracks[0]?.theta0 ?? 0) + offsetRad);
  const targetAlpha = alphaForRadius(targetR);
  eng9.hand(true, targetAlpha);
  for (let b = 0; b < 4; b++) eng9.process(buf9L, buf9R, 4096);
  eng9.hand(false, targetAlpha);
  let handRms = 0;
  for (let b = 0; b < 12; b++) {
    eng9.process(buf9L, buf9R, 4096);
    if (b >= 6) handRms = Math.max(handRms, rms(buf9L));
  }
  assert.ok(handRms > 0.04, `Dropping needle manually at +${offsetRad} rad must play music, got rms=${handRms}`);
}

console.log('[Test 10] Testing embedded cover art extraction (ID3v2 APIC & FLAC PICTURE)...');
const fakeImg = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
// Synthetic ID3v2.3 with APIC frame (image/png, picType 0x03)
const mimeBytes = Array.from('image/png', (ch) => ch.charCodeAt(0));
const apicBody = new Uint8Array([0, ...mimeBytes, 0, 3, 0, ...fakeImg]);
const id3BodyLen = 10 + apicBody.length;
const id3 = new Uint8Array(10 + id3BodyLen);
id3.set([0x49, 0x44, 0x33, 3, 0, 0], 0);
id3[6] = (id3BodyLen >> 21) & 0x7f;
id3[7] = (id3BodyLen >> 14) & 0x7f;
id3[8] = (id3BodyLen >> 7) & 0x7f;
id3[9] = id3BodyLen & 0x7f;
id3.set([0x41, 0x50, 0x49, 0x43], 10); // 'APIC'
id3[14] = (apicBody.length >> 24) & 0xff;
id3[15] = (apicBody.length >> 16) & 0xff;
id3[16] = (apicBody.length >> 8) & 0xff;
id3[17] = apicBody.length & 0xff;
id3.set(apicBody, 20);
const extractedId3 = extractCoverArt(id3);
assert.ok(extractedId3 !== null, 'Extracts ID3v2.3 APIC cover art');
assert.equal(extractedId3.mime, 'image/png');
assert.deepEqual(Array.from(extractedId3.data), Array.from(fakeImg));

// Synthetic FLAC with METADATA_BLOCK_PICTURE (type 6)
const flacPic = new Uint8Array(32 + mimeBytes.length + fakeImg.length);
const dv = new DataView(flacPic.buffer);
dv.setUint32(0, 3, false); // front cover
dv.setUint32(4, mimeBytes.length, false);
flacPic.set(mimeBytes, 8);
dv.setUint32(8 + mimeBytes.length, 0, false); // empty desc
dv.setUint32(28 + mimeBytes.length, fakeImg.length, false);
flacPic.set(fakeImg, 32 + mimeBytes.length);
const flac = new Uint8Array(8 + flacPic.length);
flac.set([0x66, 0x4c, 0x61, 0x43, 0x86], 0); // 'fLaC' + last block type 6
flac[5] = (flacPic.length >> 16) & 0xff;
flac[6] = (flacPic.length >> 8) & 0xff;
flac[7] = flacPic.length & 0xff;
flac.set(flacPic, 8);
const extractedFlac = extractCoverArt(flac);
assert.ok(extractedFlac !== null, 'Extracts FLAC METADATA_BLOCK_PICTURE cover art');
assert.equal(extractedFlac.mime, 'image/png');
assert.deepEqual(Array.from(extractedFlac.data), Array.from(fakeImg));

console.log('[Test 11] Testing full vinyl side multi-track cut & seamless background update...');
const makeTone = (freq: number, secs: number) => {
  const len = fs44 * secs;
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) buf[i] = 0.55 * Math.sin((TAU * freq * i) / fs44);
  return buf;
};
const tr1L = makeTone(220, 4);
const tr1R = makeTone(220, 4);
const tr2L = makeTone(440, 3);
const tr2R = makeTone(440, 3);
const tr3L = makeTone(660, 3);
const tr3R = makeTone(660, 3);

const singleCut = cutRecord([{ L: tr1L, R: tr1R, title: 'Track 1' }], fs44, { albumTitle: 'Test Side A' });
const sideCut = cutRecord(
  [
    { L: tr1L, R: tr1R, title: 'Track 1' },
    { L: tr2L, R: tr2R, title: 'Track 2' },
    { L: tr3L, R: tr3R, title: 'Track 3' },
  ],
  fs44,
  { albumTitle: 'Test Side A' }
);
assert.equal(sideCut.tracks.length, 3, 'Side cut contains all 3 track groove ranges');
assert.ok(sideCut.tracks[1].theta0 > sideCut.tracks[0].theta1, 'Track 2 starts after Track 1 + gap');
assert.ok(sideCut.tracks[2].theta0 > sideCut.tracks[1].theta1, 'Track 3 starts after Track 2 + gap');

const engSide = new Engine(fs);
engSide.setPower(true);
engSide.setMotor(true);
engSide.setRecord(singleCut);
engSide.cueTo(alphaForRadius(grooveRadius(singleCut.rTab, singleCut.tracks[0].theta0 + 0.1)));
const sL = new Float32Array(4096);
const sR = new Float32Array(4096);
for (let i = 0; i < 16; i++) engSide.process(sL, sR, 4096);
const thBefore = engSide.thGroove;
engSide.seamlessUpdateRecord(sideCut);
assert.equal(engSide.thGroove, thBefore, 'seamlessUpdateRecord preserves exact groove angle without reset');
engSide.process(sL, sR, 4096);
assert.ok(rms(sL) > 0.05, `Seamless side merge keeps Track 1 playing uninterrupted, got rms=${rms(sL)}`);
engSide.jumpToRadius(grooveRadius(sideCut.rTab, sideCut.tracks[1].theta0 + 0.2));
let t2Rms = 0;
for (let i = 0; i < 18; i++) {
  engSide.process(sL, sR, 4096);
  if (i >= 12) t2Rms = Math.max(t2Rms, rms(sL));
}
assert.ok(t2Rms > 0.05, `Jumping to Track 2 on full vinyl side plays audio, got rms=${t2Rms}`);

console.log('[Test 12] Testing Side A / Side B overflow split and flip playback...');
const fit3 = splitTrackDurationsForSideA([240, 240, 240], 1200);
assert.deepEqual(fit3, { sideACount: 3, hasOverflow: false }, 'Three 4-min tracks fit on Side A');
const split5 = splitTrackDurationsForSideA([300, 300, 300, 300, 300], 1200);
assert.deepEqual(split5, { sideACount: 3, hasOverflow: true }, 'Five 5-min tracks overflow 2 tracks to Side B');

const recCapA = cutRecord(
  [
    { L: tr1L, R: tr1R, title: 'Side A Tr1' },
    { L: tr2L, R: tr2R, title: 'Side A Tr2' },
    { L: tr3L, R: tr3R, title: 'Side B Overflow' },
  ],
  fs44,
  { albumTitle: 'Album — Side A', maxSideSec: 16 }
);
assert.ok(
  (recCapA.completeTrackCount ?? recCapA.tracks.length) < 3,
  `maxSideSec=16s caps Side A before Track 3 (completeTrackCount=${recCapA.completeTrackCount})`
);
const recCapB = cutRecord(
  [{ L: tr3L, R: tr3R, title: 'Side B Overflow' }],
  fs44,
  { albumTitle: 'Album — Side B' }
);

const engFlip = new Engine(fs);
engFlip.setPower(true);
engFlip.setMotor(true);
engFlip.setRecord(recCapA);
engFlip.cueTo(alphaForRadius(grooveRadius(recCapA.rTab, recCapA.tracks[0].theta0 + 0.1)));
for (let i = 0; i < 14; i++) engFlip.process(sL, sR, 4096);
engFlip.cueTo(ALPHA_REST);
for (let i = 0; i < 8; i++) engFlip.process(sL, sR, 4096);
engFlip.setRecord(recCapB);
engFlip.cueTo(alphaForRadius(grooveRadius(recCapB.rTab, recCapB.tracks[0].theta0 + 0.1)));
let flipBRms = 0;
for (let i = 0; i < 20; i++) {
  engFlip.process(sL, sR, 4096);
  assert.ok(Number.isFinite(sL[0]) && Number.isFinite(sR[0]), 'Flipped Side B outputs finite samples');
  if (i >= 14) flipBRms = Math.max(flipBRms, rms(sL));
}
assert.ok(flipBRms > 0.05, `Flipped Side B must play audio cleanly, got rms=${flipBRms}`);

console.log('ALL PHYSICS, HI-FI & WAV TESTS PASSED!');
