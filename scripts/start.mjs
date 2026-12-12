import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npxCmd = isWin ? 'npx.cmd' : 'npx';

function runStep(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', shell: isWin });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}

await runStep(process.execPath, ['scripts/build-electron.mjs']);
await runStep(npxCmd, ['tsc', '--noEmit']);
await runStep(npxCmd, ['vite', 'build']);

const electronEnv = { ...process.env };
delete electronEnv.ELECTRON_RUN_AS_NODE;

const electronProc = spawn(npxCmd, ['electron', '.'], {
  stdio: 'inherit',
  shell: isWin,
  env: electronEnv,
});

electronProc.on('exit', (code) => {
  process.exit(code ?? 0);
});
