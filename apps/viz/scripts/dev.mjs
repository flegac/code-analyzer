import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = 4201;
const root = fileURLToPath(new URL('../../..', import.meta.url));
const ng = fileURLToPath(new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url));

/** Stops a process and what it started: `cargo run` leaves the server it launched running otherwise on Windows. */
function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
}

async function serverIsRunning() {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

// `ng serve` proxies /api to the code-parser server, the backend that parses and manages the catalogue
let api = null;
if (await serverIsRunning()) {
  console.log(`code-parser server already running on port ${PORT}: using it`);
} else {
  api = spawn(
    'cargo',
    ['run', '--quiet', '--release', '--features', 'server', '--bin', 'code-parser-server', '--manifest-path', 'apps/code-parser/Cargo.toml'],
    { cwd: root, stdio: 'inherit' },
  );
  api.on('error', (error) => console.warn(`code-parser server unavailable (is cargo installed?): ${error.message}`));
}

const server = spawn(process.execPath, [ng, 'serve', ...process.argv.slice(2)], { stdio: 'inherit' });

const stopAll = () => {
  stop(api);
  stop(server);
};
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
process.on('exit', () => stop(api));
server.on('exit', (code) => {
  stop(api);
  process.exit(code ?? 0);
});
