---
name: ca-add-viewer-block
description: Add or change a pipeline block of the viewer (grouping, filtering, cards) used by layouts and filters.
---

1. Contract: `BlockDefinition` in `apps/viz/src/app/views/operations/block.ts`. Model: `blocks/settle.ts`.
2. Write it in `views/operations/blocks/` (database-only: `views/operations/datamodel/`), a pure function of graph and params.
3. A new definitions array goes into `BLOCK_DEFINITIONS` (`views/operations/registry.ts`).
4. Spec beside it; `just test-viz --include src/app/views/operations/blocks/<name>.spec.ts`.
5. To ship it in a view, use the `ca-add-view-template` skill.
