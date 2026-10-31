# code-parser

Parses a code base into a [`code-graph/2`](../../docs/graph-format.md) document: the **data** (fields,
variables) *and* the **transformations** (functions, methods) of the code, and how they relate
(`reads`, `writes`, `calls`, `imports`, `extends`...). The 3D viewer in `apps/viz` shows the result.

```bash
code-parser <ROOT> [--name NAME] [--out data/projects] [--lang python,rust,typescript]
            [--exclude GLOB]... [--scip index.scip]... [--no-ignore] [--dry-run]
```

From the repository root, `just parse path/to/code` builds and runs it.

## How it works

1. **Discovery**: `ignore` walks the tree honouring `.gitignore`; `node_modules`, `target`, `dist`... are skipped.
2. **Extraction**: [tree-sitter](https://tree-sitter.github.io) parses each file in parallel (rayon). Per file it
   collects definitions (types, fields, variables, functions, methods), imports, and every *access* inside a
   function body: a name chain such as `self.items.append` with its kind (read, write, call).
   Python, TypeScript/JavaScript (`.ts .tsx .js .jsx .mjs .cjs`) and Rust are supported.
3. **Resolution**: the facts of all files are linked. A chain is followed through `self`/`this`, module-level
   names, import bindings (relative imports, `crate::`/`super::` paths, re-exports), type members (through base
   types and declared field types). Calls of mutating methods (`append`, `push`, `insert`...) count as writes.
   When the receiver is an unknown local (`obj.value`), a member name defined exactly once in the project is
   used and the edge is marked `confidence: "heuristic"`.
4. **SCIP (optional)**: `--scip index.scip` refines the resolution of names with an exact index, for example
   `rust-analyzer scip .` or `scip-typescript index`. tree-sitter still decides what is read, written or
   called; SCIP decides which definition a name designates. Positions SCIP does not know fall back to step 3.

The output is deterministic, so graphs diff well in git.

## Limits

- No type inference: `a.b.c()` is followed only through `self`/`this`, imported names and declared field types.
- Macros (Rust `println!(...)`), decorators and `eval`-like dynamism are not looked into.
- TypeScript path aliases (`tsconfig` `paths`) are not read; non-relative imports containing `/` are matched
  by their unique suffix.
- Inline Rust `mod x { }` blocks are flattened into their file's module.

## Server

`code-parser-server` is the REST backend of the viewer (feature `server`, axum): it runs the parser on folders of the
machine and manages the catalogue of graphs in `data/projects`.

```bash
just api                   # http://127.0.0.1:4201 (--port, --host, --data <folder>)
```

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/projects` | catalogue, newest first (`code-graph/2` and legacy `relation.json` projects) |
| `GET` | `/api/projects/{name}` | one catalogue entry |
| `GET` | `/api/projects/{name}/graph` | the `code-graph/2` document |
| `GET` `PUT` | `/api/projects/{name}/config` | project configuration (`config.json`, `{}` when absent) |
| `DELETE` | `/api/projects/{name}` | remove the project folder |
| `GET` | `/api/browse?path=`, `/api/places` | sub-folders of an absolute folder and the places to start from (the viewer's file explorer) |
| `POST` | `/api/parse` | start a parse job: `{root, name?, langs?, exclude?, gitignore?, scip?}` → `202 {id, name}` |
| `GET` | `/api/jobs`, `/api/jobs/{id}` | job status (`running` / `done` / `failed`) and log |
| `GET` | `/api/projects/{name}/files/<path>.json` | other json documents of the project (presets, legacy `relation.json`, `nodes/*.json`) |
| `GET` | `/api/health`, `/` | liveness, list of endpoints |

Errors are `{"detail": message}`. One parse runs at a time (`409` otherwise); a relative `root` is resolved from the
working directory of the server. It only answers local hosts, serves `.json` files below the data directory and sends
no CORS headers, so other sites can neither start a parse nor read the graphs.

## Development

```bash
just code-parser-lint      # fmt, clippy (CLI and server)
just code-parser-test      # tests (CLI and server)
cargo run -- . --dry-run   # from apps/code-parser
```
