---
name: ca-change-graph-format
description: Change what the graph.json holds (node or edge kinds, attributes, meta) across parser and viewer.
---

1. Types: `apps/code-parser/src/graph.rs`; document it in `docs/graph-format.md`.
2. If the viewer relies on the new data, raise `FORMAT_REVISION` (`graph.rs`): older projects are parsed again.
3. Database graphs are built apart: `src/datamodel/graph.rs`.
4. Viewer types: `apps/viz/src/app/graph/model/code-graph.ts`.
5. Keep the output deterministic. `just check`.
