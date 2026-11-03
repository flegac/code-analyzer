import { distinct } from './graph-index';
import type { Rule } from './problem';
import { stronglyConnected } from './scc';

const ramp = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** Who uses whom: what everything leans on, what leans on everything, and what nothing uses. */
export const USAGE_RULES: readonly Rule[] = [
  {
    id: 'hub',
    label: 'Used by very many',
    summary: 'A node that many different nodes use.',
    why: 'Everything depends on it: a change to it, or a bug in it, reaches everywhere.',
    weight: 'Up to 8 users 0, 40 or more 1.',
    needs: 'Calls, reads and writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        const users = distinct(index.into(id).map((edge) => edge.source));
        if (users.length > 8) found.node(id, ramp(users.length, 8, 40), `used by ${users.length} nodes`);
      }
    },
  },
  {
    id: 'uses-a-lot',
    label: 'Uses very many',
    summary: 'A node that uses many different nodes.',
    why: 'It is coupled to much of the code: it breaks whenever any of them changes, and it probably does several things.',
    weight: 'Up to 15 used nodes 0, 50 or more 1.',
    needs: 'Calls, reads and writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        const used = distinct(index.out(id).map((edge) => edge.target));
        if (used.length > 15) found.node(id, ramp(used.length, 15, 50), `uses ${used.length} nodes`);
      }
    },
  },
  {
    id: 'unused',
    label: 'Nothing uses it',
    summary: 'Code or data that no other node uses.',
    why: 'Dead code costs reading and maintenance. It may be an entry point, hence the low weight.',
    weight: 'Always 0.35.',
    needs: 'Calls, reads and writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (index.isStructure(id) || index.kindOf(id) === 'symbol') continue;
        if (index.into(id).length === 0) found.node(id, 0.35, 'no node uses it');
      }
    },
  },
  {
    id: 'call-cycle',
    label: 'Calls in a cycle',
    summary: 'Operations that call one another, directly or through others.',
    why: 'Mutual dependency: the operations cannot be understood or changed apart. Recursion is a cycle of one and is left alone.',
    weight: 'A cycle of two 0.5, each further member adds 0.05 (0.9 at most). Every call inside the cycle is 0.6.',
    needs: 'Calls shown.',
    appliesTo: 'both',
    check(index, report) {
      const found = report(this);
      const ids = distinct(index.uses.filter((edge) => edge.kind === 'calls').flatMap((edge) => [edge.source, edge.target]));
      for (const group of stronglyConnected(ids, index.successors('calls'))) {
        if (group.length < 2) continue;
        const members = new Set(group);
        const weight = Math.min(0.9, 0.5 + 0.05 * (group.length - 2));
        for (const id of group) found.node(id, weight, `in a cycle of ${group.length} calls`);
        for (const edge of index.uses) if (edge.kind === 'calls' && members.has(edge.source) && members.has(edge.target)) found.link(edge.source, edge.target, 0.6, 'closes a cycle of calls');
      }
    },
  },
  {
    id: 'heavy-link',
    label: 'Heavy link',
    summary: 'A single node uses another a great many times.',
    why: 'Tight coupling: the two are really one thing, or the user is doing the used one\'s work.',
    weight: 'Up to 10 uses 0, 50 or more 1.',
    needs: 'Calls, reads and writes shown.',
    appliesTo: 'links',
    check(index, report) {
      const found = report(this);
      for (const edge of index.uses) {
        const count = edge.count ?? 1;
        if (count > 10) found.link(edge.source, edge.target, ramp(count, 10, 50), `used ${count} times`);
      }
    },
  },
];
