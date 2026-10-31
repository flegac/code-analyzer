import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { startApi } from './api.mjs';
import './sync-projects.mjs';

// `ng serve` proxies /api to this helper, which runs the parser and serves data/projects live
startApi();

const ng = fileURLToPath(new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url));
const server = spawn(process.execPath, [ng, 'serve', ...process.argv.slice(2)], { stdio: 'inherit' });
server.on('exit', (code) => process.exit(code ?? 0));
