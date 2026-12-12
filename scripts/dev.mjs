import { spawn } from 'node:child_process';
import http from 'node:http';

const isWin = process.platform === 'win32';
const npxCmd = isWin ? 'npx.cmd' : 'npx';

function runStep(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', shell: isWin });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}

function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) reject(new Error('Vite dev server timeout'));
        else setTimeout(check, 250);
      });
    };
    check();
  });
}

await runStep(process.execPath, ['scripts/build-electron.mjs']);

const viteProc = spawn(npxCmd, ['vite', '--port', '5173', '--strictPort'], {
  stdio: 'inherit',
  shell: isWin,
});

await waitForServer('http://localhost:5173');

const electronEnv = { ...process.env, VITE_DEV_SERVER_URL: 'http://localhost:5173' };
delete electronEnv.ELECTRON_RUN_AS_NODE;

const electronProc = spawn(npxCmd, ['electron', '.'], {
  stdio: 'inherit',
  shell: isWin,
  env: electronEnv,
});

const cleanup = () => {
  try { viteProc.kill(); } catch {}
  try { electronProc.kill(); } catch {}
};

electronProc.on('exit', (code) => {
  cleanup();
  process.exit(code ?? 0);
});

process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
