# code-parser

Parses a code base into a [`code-graph/3`](../../docs/graph-format.md) document: the **data** (fields,
variables) *and* the **transformations** (functions, methods) of the code, and how they relate
(`reads`, `writes`, `calls`, `imports`, `extends`...). The 3D viewer in `apps/viz` shows the result.

```bash
code-parser <ROOT> [--name NAME] [--out data/projects] [--lang python,rust,typescript,java,cpp,glsl,slang,sql]
            [--exclude GLOB]... [--scip index.scip]... [--no-ignore] [--dry-run]
```

From the repository root, `just parse path/to/code` builds and runs it.

## How it works

1. **Discovery**: `ignore` walks the tree honouring `.gitignore`; `node_modules`, `target`, `dist`... are skipped.
2. **Extraction**: [tree-sitter](https://tree-sitter.github.io) parses each file in parallel (rayon). Per file it
   collects definitions (types, fields, variables, functions, methods), imports, and every *access* inside a
   function body: a name chain such as `self.items.append` with its kind (read, write, call).
   Python, TypeScript/JavaScript (`.ts .tsx .js .jsx .mjs .cjs`) and Rust are supported.
   Java (`.java`), C/C++ (`.c .h .cc .cpp .cxx .hh .hpp .hxx .ipp .inl .tpp`), GLSL (`.glsl .vert .frag .geom .comp
   .tesc .tese`) and Slang (`.slang .hlsl .hlsli`) are supported too. SQL (`.sql .psql .pgsql .ddl`) is read as a database: a table is a class and
   its columns are its fields (`dataType`, `key`: primary, foreign or unique); a foreign key (`REFERENCES`, `FOREIGN KEY`)
   types the column with the table it points to; views, functions, procedures and triggers are functions that read and
   write the columns they name (a bare column is matched to the one table that has it, a statement naming a table
   without columns reads or writes the table as a whole) and call one another (`CALL`, `EXEC`). Procedure headers of MySQL and
   T-SQL are read from the text in front of their body, which the grammar does not cover. Java files are modules named after their path
   (`src.main.java.com.x.Foo`), imports are matched by package suffix and the standard library is `java.*`/`javax.*`.
   C-like files keep their extension in the module id (`src.foo.h`, `src.foo.cpp`); `#include`s are looked up beside
   the file, then anywhere in the project; namespaces are flattened; a method defined outside its class
   (`void Foo::bar() {}`) joins the class declared in the header; names not imported (a function of a header, a class
   of the same package) are resolved when one definition carries the name. GLSL interface blocks are types with an
   instance, Slang `extension`s add members to their type and `import a.b;` loads `a/b.slang`.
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
just api                   # http://127.0.0.1:4201 (--port, --host, --data <folder>, --layouts <folder>, --profiles <folder>)
```

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/projects` | catalogue, newest first (one entry per project holding a `code-graph/3` graph) |
| `GET` | `/api/projects/{name}` | one catalogue entry |
| `GET` | `/api/projects/{name}/graph` | the `code-graph/3` document |
| `GET` `PUT` | `/api/projects/{name}/config` | project configuration (`config.json`, `{}` when absent) |
| `DELETE` | `/api/projects/{name}` | remove the project folder |
| `GET` | `/api/projects/{name}/problems?notion=` | the `problem-report/1` of a project (see `docs/problem-report-format.md`); notions `data-oriented`, `hierarchy`, `usage` |
| `GET` | `/api/audit/rules` | the rules of every notion, with their codes |
| `GET` | `/api/layouts`, `/api/filters`, `/api/styles` | placements, filters and styles of the viewer (`{id, name, description}`), by name |
| `GET` `PUT` `DELETE` | `/api/layouts/{id}` | one layout as json; `PUT` stores a mapping with a `name` as yaml |
| `GET` `PUT` | `/api/layouts/{id}/yaml` | the yaml text as written (comments kept); `PUT` takes the raw text and refuses invalid yaml |
| same three | `/api/filters`, `/api/styles` | the filters and the styles, kept the same way in `data/filters` and `data/styles` |
| `GET` | `/api/live/{name}/files`, `/graph` | files of the live project, and its graph with the revision deltas are counted from |
| `GET` | `/api/live/{name}/source/<path>` | text of a file as the server has it |
| `GET` | `/api/live/{name}/cst/<path>?depth=` | the concrete syntax tree of a file, kept up to date (default depth 64, max 256) |
| `PATCH` | `/api/live/{name}/files/<path>` | edits `{changes: [{start, end, text}]}` (UTF-8 byte offsets), applied in memory and on disk |
| `GET` `PUT` | `/api/live/{name}/node?id=<node id>` | the lines of a node (the whole file for a module): text, byte range, file; `PUT {original, text}` replaces them, `409` if they no longer read `original` |
| `POST` | `/api/live/{name}/check` | syntax problems a file would have with `{path, changes}` applied, nothing written |
| `PUT` `POST` | `/api/live/{name}/files/<path>` | replaces the text of a file / creates a file `{text}` |
| `GET` | `/api/ws` | WebSocket, see below |
| `GET` | `/api/browse?path=`, `/api/places` | sub-folders of an absolute folder and the places to start from (the viewer's file explorer) |
| `POST` | `/api/parse` | start a parse job: `{root, name?, langs?, exclude?, gitignore?, scip?}` → `202 {id, name}` |
| `GET` | `/api/jobs`, `/api/jobs/{id}` | job status (`running` / `done` / `failed`) and log |
| `GET` | `/api/projects/{name}/files/<path>.json` | other json documents of the project (such as presets) |
| `GET` | `/api/health`, `/` | liveness, list of endpoints |

Errors are `{"detail": message}`. One parse runs at a time (`409` otherwise); a relative `root` is resolved from the
working directory of the server. It only answers local hosts, serves `.json` files below the data directory and sends
no CORS headers, so other sites can neither start a parse nor read the graphs.

## Live projects

A project is a folder on disk (its location is recorded in `data/projects/<name>/project.json` by the parse).
The first time a client asks for it, the server opens it as a **live project**: every source file is parsed with
[tree-sitter](https://tree-sitter.github.io) and its syntax tree is kept in memory, the folder is watched with
[notify](https://docs.rs/notify), and from then on only what changes is parsed again, from the previous tree
(`Tree::edit` + reparse), before the graph is resolved again from the cached facts. Every change, whether it
comes from the disk or from an edit sent to the server, becomes a **delta** broadcast to the clients.

The WebSocket (`/api/ws`) carries JSON text frames, `type` selects the message:

| Client → server | Meaning |
| --- | --- |
| `{type: "subscribe", project}` | follow a project: answered by a `snapshot`, then `delta`s |
| `{type: "unsubscribe", project}` | stop following |
| `{type: "open", project, path}` | ask for the text of a file |
| `{type: "edit", project, path, changes}` | edits, as in `PATCH` |
| `{type: "replace", project, path, text}` | whole new text |

| Server → client | Meaning |
| --- | --- |
| `snapshot {project, revision, graph}` | the whole graph; sent again if deltas were missed or the project was parsed again |
| `delta {project, change: {revision, files, delta: {nodes, removedNodes, edges, removedEdges}}}` | what changed; upsert `nodes`/`edges`, delete the removed ones; ignore a revision not above the snapshot's |
| `file`, `edited`, `error` | answers |

### Server architecture (hexagonal)

`src/server` keeps the services at the centre; they meet the outside world only through **ports** (traits), and each
technology is an **adapter** that implements a port. `tests/architecture.rs` fails on any other dependency.

| Part | Role | May use |
| --- | --- | --- |
| `model` | catalogue entries, project source, errors | - |
| `port` | `Catalogue` (metadata), `ProjectFiles` (graphs, configs, documents), `DocumentStore` (placements, filters, styles) | model |
| `service` | use cases: `ProjectService`, `Library`, `Live`, `Jobs`, `Refresher`, `Explorer`; no HTTP, no technology | model, port |
| `adapter` | `FileProjects` (project folders), `SqliteCatalogue`, `YamlStore` | model, port |
| `api` | axum routes, status codes, JSON; the only part that knows HTTP | model, port, service |

`server/mod.rs` is the composition root: it picks the adapters from `Settings`. Replacing a technology (Postgres for the
catalogue, S3 for the graphs, a database for the yaml documents) is one new adapter and one line there.

The catalogue is kept in SQLite by default (`--catalogue sqlite --database data/catalogue.db`), so listing the projects no
longer reads every graph. Graphs and configs stay in files. At startup the projects that have a folder but no catalogue
entry are indexed, so an existing data folder is picked up as it is. The database carries a schema version (`PRAGMA user_version`): when it differs from the one the program expects, the tables are
dropped and filled again from the project folders. Nothing is migrated; bump `SCHEMA_VERSION` in `adapter/sqlite.rs` when the tables change.
`--catalogue files` reads the catalogue from the
folders, as before.

The language servers (LSP) are the next step: this server would be their client, to ask `rust-analyzer`, `pyright`
or `tsserver` for renames, code actions and refactorings, and apply the resulting edits through the same path.
Folders are matched with the root `.gitignore` only when a file appears, whereas the first parse honours all
ignore files.

## Development

```bash
just check                 # fmt, clippy and tests of every app
cargo run -- . --dry-run   # from apps/code-parser
```
