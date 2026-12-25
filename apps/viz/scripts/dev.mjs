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
const frontOnly = process.argv.includes('--front');
const ngArgs = process.argv.slice(2).filter((arg) => arg !== '--front');
// another port than Angular's 4200, when something else holds it (see .env.example)
const port = process.env.CODE_ANALYZER_VIZ_PORT;
if (port && !ngArgs.some((arg) => arg.startsWith('--port'))) ngArgs.push('--port', port);
let api = null;
if (frontOnly) {
  console.log('front only: connect to a code-parser server from Settings › Server connection');
} else if (await serverIsRunning()) {
  console.log(`code-parser server already running on port ${PORT}: using it`);
} else {
  api = spawn(
    'cargo',
    ['run', '--quiet', '--release', '--features', 'server', '--bin', 'code-parser-server', '--manifest-path', 'apps/code-parser/Cargo.toml'],
    { cwd: root, stdio: 'inherit' },
  );
  api.on('error', (error) => console.warn(`code-parser server unavailable (is cargo installed?): ${error.message}`));
}

const server = spawn(process.execPath, [ng, 'serve', ...ngArgs], { stdio: 'inherit' });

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
