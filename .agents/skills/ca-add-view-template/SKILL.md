---
name: ca-add-view-template
description: Add or change a shipped layout, filter or style yaml (the views of the viewer).
---

1. Edit `apps/code-parser/{layouts,filters,styles}/<id>.yaml` (not `data/`, which is the local copy).
2. Raise `SEED_REVISION` in `apps/code-parser/src/server/adapter/yaml.rs`, or existing installs keep the old files.
3. New file: add it to `LAYOUT_SEEDS`, `FILTER_SEEDS` or `PROFILE_SEEDS` there. A removed one goes to `RETIRED_SEEDS`.
4. Each filter and style has a layout of the same id.
5. `just test-parser yaml` and `just test-viz --include 'src/app/views/**/*-seeds.spec.ts'`.
