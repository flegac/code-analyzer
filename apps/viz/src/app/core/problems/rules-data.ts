import { distinct } from './graph-index';
import type { Rule } from './problem';

const ramp = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** Data and the operations that use it belong together: what reaches across, or has no owner, is wrong. */
export const DATA_RULES: readonly Rule[] = [
  {
    id: 'foreign-data',
    label: 'Data of another cluster',
    summary: 'An operation reads or writes data that sits in another cluster than its own.',
    why: 'Data and the operations that use it should be gathered. An operation reaching into another cluster for its data is probably in the wrong place, or the data is.',
    weight: 'A read counts 0.6, a write 0.9: changing what belongs to another cluster is worse than looking at it.',
    needs: 'Reads and writes shown, and the nodes grouped in clusters (the data oriented placement).',
    appliesTo: 'links',
    check(index, report) {
      const found = report(this);
      for (const edge of index.uses) {
        if ((edge.kind !== 'reads' && edge.kind !== 'writes') || !index.isOperation(edge.source) || !index.isData(edge.target)) continue;
        const user = index.clusterOf(edge.source);
        const owner = index.clusterOf(edge.target);
        if (user === null || owner === null || user === owner) continue;
        found.link(edge.source, edge.target, edge.kind === 'writes' ? 0.9 : 0.6, `${edge.kind === 'writes' ? 'writes' : 'reads'} data of cluster ${owner} from cluster ${user}`);
      }
    },
  },
  {
    id: 'cross-call',
    label: 'Call across clusters',
    summary: 'An operation calls an operation of another cluster.',
    why: 'Some calls between clusters are the very reason there are several. Many of them tell that the clusters are cut in the wrong place. Mild on its own.',
    weight: 'Always 0.25.',
    needs: 'Calls shown, and the nodes grouped in clusters.',
    appliesTo: 'links',
    check(index, report) {
      const found = report(this);
      for (const edge of index.uses) {
        if (edge.kind !== 'calls') continue;
        const from = index.clusterOf(edge.source);
        const to = index.clusterOf(edge.target);
        if (from !== null && to !== null && from !== to) found.link(edge.source, edge.target, 0.25, `calls from cluster ${from} to cluster ${to}`);
      }
    },
  },
  {
    id: 'shared-writes',
    label: 'Written from many places',
    summary: 'A piece of data is written by several operations.',
    why: 'Shared mutable data is where bugs hide: nobody owns it, and any writer can break what the others expect.',
    weight: 'Two writers 0.25, three 0.5, five or more 1.',
    needs: 'Writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (!index.isData(id)) continue;
        const writers = distinct(index.into(id, 'writes').map((edge) => edge.source));
        if (writers.length >= 2) found.node(id, ramp(writers.length, 1, 5), `${writers.length} operations write it`);
      }
    },
  },
  {
    id: 'writers-clusters',
    label: 'Written from several clusters',
    summary: 'The operations that write a piece of data are in different clusters.',
    why: 'Data with writers in several clusters has no home: it is the glue between parts that should not know each other.',
    weight: 'Two clusters 0.5, three or more 1.',
    needs: 'Writes shown, and the nodes grouped in clusters.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (!index.isData(id)) continue;
        const clusters = distinct(index.into(id, 'writes').flatMap((edge) => index.clusterOf(edge.source) ?? []));
        if (clusters.length >= 2) found.node(id, ramp(clusters.length, 1, 3), `written from ${clusters.length} clusters`);
      }
    },
  },
  {
    id: 'dead-data',
    label: 'Data nobody reads',
    summary: 'A piece of data is written but never read, or neither read nor written.',
    why: 'Data that is never read is dead weight, or a read that went missing.',
    weight: 'Written and never read 0.6; not used at all 0.4.',
    needs: 'Reads and writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (!index.isData(id)) continue;
        const reads = index.into(id, 'reads').length;
        const writes = index.into(id, 'writes').length;
        if (reads > 0) continue;
        if (writes > 0) found.node(id, 0.6, 'written, never read');
        else found.node(id, 0.4, 'neither read nor written');
      }
    },
  },
  {
    id: 'wide-operation',
    label: 'Operation touching a lot of data',
    summary: 'An operation reads or writes many different pieces of data.',
    why: 'An operation that needs that much data does too much, or the data should be one thing.',
    weight: 'Up to 10 pieces of data 0; 40 or more 1.',
    needs: 'Reads and writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (!index.isOperation(id)) continue;
        const data = distinct(index.out(id, 'reads', 'writes').map((edge) => edge.target));
        if (data.length > 10) found.node(id, ramp(data.length, 10, 40), `touches ${data.length} pieces of data`);
      }
    },
  },
  {
    id: 'scattered-operation',
    label: 'Operation spread over clusters',
    summary: 'An operation uses data from three clusters or more.',
    why: 'It stands between parts that are meant to be apart: it knows too much about the whole.',
    weight: 'Three clusters 0.25, six or more 1.',
    needs: 'Reads and writes shown, and the nodes grouped in clusters.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (!index.isOperation(id)) continue;
        const clusters = distinct(index.out(id, 'reads', 'writes').flatMap((edge) => index.clusterOf(edge.target) ?? []));
        if (clusters.length >= 3) found.node(id, ramp(clusters.length, 2, 6), `uses data of ${clusters.length} clusters`);
      }
    },
  },
  {
    id: 'idle-operation',
    label: 'Operation nobody calls',
    summary: 'An operation that no one calls and that touches no data.',
    why: 'Code that does nothing and is not used. It may be an entry point, hence the low weight.',
    weight: 'Always 0.3.',
    needs: 'Calls, reads and writes shown.',
    appliesTo: 'nodes',
    check(index, report) {
      const found = report(this);
      for (const id of index.nodes.keys()) {
        if (!index.isOperation(id)) continue;
        if (index.into(id, 'calls').length === 0 && index.out(id, 'reads', 'writes').length === 0) found.node(id, 0.3, 'no caller, no data');
      }
    },
  },
];
