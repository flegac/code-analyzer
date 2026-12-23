# code-parser (Rust)

Pipeline: `walk` → `lang` (tree-sitter plugins, per-file `facts`) → `resolve` → `graph`.

- `unsafe` is forbidden. Format with `just fmt`; clippy runs with `-D warnings`.
- Module layers: `MAY_USE` in `tests/architecture.rs`. Server is hexagonal:
  `model` ← `port` ← `adapter` / `service` ← `api`; only `api` uses axum.
- Cargo features: `database`, `server`. Test with `--all-features` (the `just` recipes do).
- Tests sit beside their module (`x/tests.rs`).
- A language is data (`plugins/<id>/`), not Rust code.
- Shipped `layouts/`, `filters/`, `styles/` are embedded: see the `ca-add-view-template` skill before editing.
