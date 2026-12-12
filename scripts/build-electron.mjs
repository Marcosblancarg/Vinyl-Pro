import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
fs.mkdirSync(path.join(root, 'src/audio/generated'), { recursive: true });
fs.mkdirSync(path.join(root, 'dist-electron'), { recursive: true });

// 1. Bundle AudioWorklet into a self-contained IIFE so it loads identically in Vite dev and Electron file://
await build({
  entryPoints: [path.join(root, 'src/audio/turntable.worklet.ts')],
  outfile: path.join(root, 'src/audio/generated/turntable-worklet.js'),
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  minify: false,
  sourcemap: false,
});

// 2. Build Electron main & preload
await build({
  entryPoints: [
    path.join(root, 'electron/main.ts'),
    path.join(root, 'electron/preload.ts'),
  ],
  outdir: path.join(root, 'dist-electron'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['electron'],
  outExtension: { '.js': '.cjs' },
  sourcemap: false,
});

console.log('[build-electron] Built AudioWorklet bundle and Electron main/preload.');
