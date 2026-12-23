---
name: ca-add-language
description: Add a programming language to the parser, or fix what it extracts from one.
---

1. A language is a folder of data in `apps/code-parser/plugins/<id>/`: `plugin.json`, a wasm grammar, `queries/*.scm`.
   Read `plugins/README.md`; copy the closest language.
2. Inspect syntax (from `apps/code-parser`): `TREE=<id> TREE_FILE=<file> cargo test show_tree -- --ignored --nocapture`.
   Refused plugin: `cargo test check_plugins -- --ignored --nocapture`.
3. Add a fixture and its expected facts in `tests/fixtures/<id>/`, compared by `src/lang/plugin/tests.rs`.
4. Rust code only for what queries cannot say (a `processor` or a `resolution`).
5. `just test-parser lang`.
