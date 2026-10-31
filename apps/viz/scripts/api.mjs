import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCatalog } from './catalog.mjs';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const LANGUAGES = ['python', 'typescript', 'rust'];
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_BODY = 64 * 1024;
const MAX_LOG = 20_000;
const MAX_JOBS = 20;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Local helper of the viewer: runs the parser on a folder and serves `data/projects` live. */
export function startApi({ repo = REPO, port = 4201 } = {}) {
  const projects = join(repo, 'data', 'projects');
  const manifest = join(repo, 'apps', 'code-parser', 'Cargo.toml');
  const jobs = new Map();
  let counter = 0;

  /** The command running the parser: `CODE_PARSER_BIN` when set, else cargo (always up to date). */
  const parserCommand = (args) => {
    if (process.env.CODE_PARSER_BIN) return { command: process.env.CODE_PARSER_BIN, args };
    return { command: 'cargo', args: ['run', '--quiet', '--release', '--manifest-path', manifest, '--', ...args] };
  };

  const parseArguments = (body) => {
    const root = typeof body.root === 'string' ? body.root.trim() : '';
    if (!root) throw new HttpError(400, 'root is required');
    const absolute = resolve(repo, root);
    if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
      throw new HttpError(400, `${absolute} is not a folder`);
    }

    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : basename(absolute);
    if (!NAME.test(name)) throw new HttpError(400, `"${name}" is not a valid project name (letters, digits, . _ -)`);

    const langs = Array.isArray(body.langs) ? body.langs : [];
    if (!langs.every((lang) => LANGUAGES.includes(lang))) throw new HttpError(400, 'unknown language');
    const exclude = Array.isArray(body.exclude) ? body.exclude.filter((glob) => typeof glob === 'string' && glob.trim()) : [];
    if (exclude.some((glob) => glob.length > 200)) throw new HttpError(400, 'exclude pattern too long');

    const args = [absolute, '--name', name, '--out', projects];
    if (langs.length > 0) args.push('--lang', langs.join(','));
    for (const glob of exclude) args.push('--exclude', glob.trim());
    return { name, args };
  };

  const runJob = (job, args) => {
    const append = (chunk) => {
      job.log = (job.log + chunk).slice(-MAX_LOG);
    };
    const { command, args: commandArgs } = parserCommand(args);
    append(`$ ${command === 'cargo' ? 'cargo run --release' : command} ... (the first run compiles the parser, it can take minutes)\n`);

    const child = spawn(command, commandArgs, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (error) => {
      append(`\n${error.message}\n`);
      job.status = 'failed';
    });
    child.on('close', (code) => {
      if (job.status === 'failed') return;
      job.status = code === 0 ? 'done' : 'failed';
      if (code !== 0) append(`\nexit code ${code}\n`);
    });
  };

  const startJob = (body) => {
    const { name, args } = parseArguments(body);
    if ([...jobs.values()].some((job) => job.status === 'running')) {
      throw new HttpError(409, 'an analysis is already running');
    }
    counter += 1;
    const job = { id: String(counter), name, status: 'running', log: '' };
    jobs.set(job.id, job);
    for (const id of [...jobs.keys()].slice(0, Math.max(0, jobs.size - MAX_JOBS))) jobs.delete(id);
    runJob(job, args);
    return job;
  };

  /** `data/projects/<path>`, without ever leaving that folder. */
  const dataFile = (path) => {
    const target = resolve(projects, path);
    if (target !== projects && !target.startsWith(projects + sep)) throw new HttpError(400, 'bad path');
    if (!existsSync(target) || !statSync(target).isFile()) throw new HttpError(404, 'not found');
    const real = realpathSync(target);
    if (!real.startsWith(realpathSync(projects) + sep)) throw new HttpError(400, 'bad path');
    return target;
  };

  const readBody = (request) =>
    new Promise((resolveBody, reject) => {
      let size = 0;
      const chunks = [];
      request.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          reject(new HttpError(413, 'body too large'));
          request.destroy();
        } else chunks.push(chunk);
      });
      request.on('end', () => {
        try {
          resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          reject(new HttpError(400, 'invalid JSON'));
        }
      });
      request.on('error', reject);
    });

  const json = (response, status, value) => {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify(value));
  };

  /** A page of another site must not be able to start an analysis, nor read the graphs. */
  const checkOrigin = (request) => {
    if (!LOCAL_HOST.test(request.headers.host ?? '')) throw new HttpError(403, 'forbidden host');
    const origin = request.headers.origin;
    if (origin && !LOCAL_HOST.test(origin.replace(/^https?:\/\//, ''))) throw new HttpError(403, 'forbidden origin');
  };

  const handle = async (request, response) => {
    checkOrigin(request);
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = decodeURIComponent(url.pathname);

    if (request.method === 'GET' && path === '/api/health') return json(response, 200, { ok: true });

    if (request.method === 'POST' && path === '/api/parse') {
      if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
        throw new HttpError(415, 'expected application/json');
      }
      const job = startJob(await readBody(request));
      return json(response, 202, { id: job.id, name: job.name });
    }

    const jobMatch = /^\/api\/jobs\/(\d+)$/.exec(path);
    if (request.method === 'GET' && jobMatch) {
      const job = jobs.get(jobMatch[1]);
      if (!job) throw new HttpError(404, 'unknown job');
      return json(response, 200, job);
    }

    if (request.method === 'GET' && path === '/api/data/catalog.json') {
      return json(response, 200, buildCatalog(projects));
    }
    if (request.method === 'GET' && path.startsWith('/api/data/')) {
      const file = dataFile(path.slice('/api/data/'.length));
      if (extname(file) !== '.json') throw new HttpError(404, 'not found');
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return response.end(readFileSync(file));
    }
    throw new HttpError(404, 'not found');
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent) return response.end();
      const status = error instanceof HttpError ? error.status : 500;
      json(response, status, { error: error.message });
    });
  });
  server.on('error', (error) => console.warn(`analysis API unavailable: ${error.message}`));
  server.listen(port, '127.0.0.1', () => console.log(`analysis API on http://127.0.0.1:${port}`));
  return server;
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) startApi();
