import { distinct } from './graph-index';
import type { Rule } from './problem';
import { stronglyConnected } from './scc';

const ramp = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** The architecture: who depends on whom between folders, files and types, and how big the parts are. */
export const HIERARCHY_RULES: readonly Rule[] = [
  {
    id: 'import-cycle',
    label: 'Import cycle',
    summary: 'Files or folders that import one another, directly or through others.',
    why: 'Parts in a cycle cannot be understood, tested or changed one without the others: they are one part in disguise.',
    weight: 'A cycle of two 0.6, each further member adds 0.1 (1 at five). Every import inside the cycle is 1.',
    needs: 'Imports shown.',
    appliesTo: 'both',
    check(index, report) {
      const found = report(this);
      const ids = distinct(index.uses.filter((edge) => edge.kind === 'imports').flatMap((edge) => [edge.source, edge.target]));
      for (const group of stronglyConnected(ids, index.successors('imports'))) {
        if (group.length < 2) continue;
        const members = new Set(group);
        const weight = Math.min(1, 0.6 + 0.1 * (group.length - 2));
        for (const id of group) found.node(id, weight, `in an import cycle of ${group.length}`);
        for (const edge of index.uses) if (edge.kind === 'imports' && members.has(edge.source) && members.has(edge.target)) found.link(edge.source, edge.target, 1, 'closes an import cycle');
      }
    },
  },
  {
    id: 'large-part',
    label: 'Part that holds too much',
    summary: 'A folder or file with many members, or a type with many fields and methods.',
    why: 'A part that big has several jobs: it is hard to read and every change touches it.',
    weight: 'Files and folders: up to 20 members 0, 80 or more 1. Types: up to 15 members 0, 55 or more 1.',
    needs: 'The members of the part shown (their kinds not filtered out).',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const [id, node] of index.nodes) {
        const held = index.heldBy(id).length;
        if (node.kind === 'package' || node.kind === 'module') {
          if (held > 20) found.node(id, ramp(held, 20, 80), `holds ${held} members`);
        } else if (node.kind === 'class' || node.kind === 'interface' || node.kind === 'enum') {
          if (held > 15) found.node(id, ramp(held, 15, 55), `holds ${held} members`);
        }
      }
    },
  },
  {
    id: 'deep-inheritance',
    label: 'Deep inheritance',
    summary: 'A type that extends a type that extends a type, four levels or more.',
    why: 'Each level hides behaviour in a parent: deep chains are brittle and hard to follow.',
    weight: 'Three levels 0, four 0.25, seven or more 1; the links of the chain weigh the same.',
    needs: 'Inheritance shown.',
    appliesTo: 'both',
    check(index, report) {
      const found = report(this);
      const depth = new Map<string, number>();
      const depthOf = (id: string, seen: ReadonlySet<string>): number => {
        const known = depth.get(id);
        if (known !== undefined) return known;
        if (seen.has(id)) return 0;
        const chain = new Set([...seen, id]);
        const parents = index.out(id, 'extends');
        const value = parents.length === 0 ? 1 : 1 + Math.max(...parents.map((edge) => depthOf(edge.target, chain)));
        depth.set(id, value);
        return value;
      };
      for (const id of index.nodes.keys()) {
        const levels = depthOf(id, new Set());
        if (levels < 4) continue;
        const weight = ramp(levels, 3, 7);
        found.node(id, weight, `${levels} levels of inheritance`);
        for (const edge of index.out(id, 'extends')) found.link(edge.source, edge.target, weight, 'part of a deep chain');
      }
    },
  },
  {
    id: 'many-imports',
    label: 'Imports a lot',
    summary: 'A file that imports many other files.',
    why: 'It depends on much of the code base: any change anywhere may reach it.',
    weight: 'Up to 12 imports 0, 42 or more 1.',
    needs: 'Imports shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        const imported = distinct(index.out(id, 'imports').map((edge) => edge.target));
        if (imported.length > 12) found.node(id, ramp(imported.length, 12, 42), `imports ${imported.length} parts`);
      }
    },
  },
  {
    id: 'imported-everywhere',
    label: 'Imported everywhere',
    summary: 'A file that very many files import.',
    why: 'Everything depends on it, so it cannot change freely. Often legitimate (a utility), hence the low ceiling.',
    weight: 'Up to 20 importers 0, at most 0.5 (from 80).',
    needs: 'Imports shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        const importers = distinct(index.into(id, 'imports').map((edge) => edge.source));
        if (importers.length > 20) found.node(id, 0.5 * ramp(importers.length, 20, 80), `imported by ${importers.length} parts`);
      }
    },
  },
];
