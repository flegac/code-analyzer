import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import './sync-projects.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const ng = fileURLToPath(new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url));

// `ng serve` proxies /api to the code-parser server, which runs the parser and serves data/projects live
const api = spawn('uv', ['run', '--project', 'apps/code-parser/server', 'code-parser-server'], {
  cwd: root,
  stdio: 'inherit',
});
api.on('error', (error) => console.warn(`code-parser server unavailable (is uv installed?): ${error.message}`));

const server = spawn(process.execPath, [ng, 'serve', ...process.argv.slice(2)], { stdio: 'inherit' });

const stop = () => {
  api.kill();
  server.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => {
  api.kill();
  process.exit(code ?? 0);
});
