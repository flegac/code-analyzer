import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { writeCatalog } from './catalog.mjs';

const source = fileURLToPath(new URL('../../../data/projects', import.meta.url));
const target = fileURLToPath(new URL('../public/projects', import.meta.url));

rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });

const { projects } = writeCatalog(source, `${target}/catalog.json`);
console.log(`catalogue: ${projects.length} graph(s)`);
