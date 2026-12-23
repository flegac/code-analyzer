# code-parser

Parses a code base into a [`code-graph/3`](../../docs/graph-format.md) document: the **data** (fields,
variables) *and* the **transformations** (functions, methods) of the code, and how they relate
(`reads`, `writes`, `calls`, `imports`, `extends`...). The 3D viewer in `apps/viz` shows the result. Its server can
also read the data model of a database into a graph of tables and foreign keys (see [Data models](#data-models)).

```bash
code-parser <ROOT> [--name NAME] [--out data/projects] [--lang python,rust,typescript,java,cpp,glsl,slang,sql]
            [--exclude GLOB]... [--scip index.scip]... [--no-ignore] [--dry-run]
```

Run it from the repository root: `just parse path/to/code` (the options above follow).

## How it works

1. **Discovery**: `ignore` walks the tree honouring `.gitignore`; `node_modules`, `target`, `dist`... are skipped.
2. **Extraction**: [tree-sitter](https://tree-sitter.github.io) parses each file in parallel (rayon). Per file it
   collects definitions (types, fields, variables, functions, methods), imports, and every *access* inside a
   function body: a name chain such as `self.items.append` with its kind (read, write, call). Each language is a
   [plugin](plugins/README.md): data (a manifest, a WebAssembly grammar and tree-sitter queries) that the server also
   loads while it runs.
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

`just api` starts it on http://127.0.0.1:4201; its flags follow the recipe: `--port`, `--host`, `--data <folder>`,
`--layouts <folder>`, `--profiles <folder>`, `--plugins <folder>`.

On startup the server lists on stderr what it is connected to: the catalogue backend (SQLite file or the project
folders), the data folders, the vault configuration, the workspace and the allowed hosts. It then logs each call to the
API with its method, path, status and duration; `4xx` answers are warnings, `5xx` errors.
The logs use `tracing-subscriber`'s standard format; `RUST_LOG` follows the usual tracing directives (`info` by
default, `warn` to keep only warnings and errors, `info,code_parser::server::api=debug` for more detail on one module).

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/projects` | catalogue, newest first (one entry per project holding a `code-graph/3` graph) |
| `GET` | `/api/projects/{name}` | one catalogue entry |
| `GET` | `/api/projects/{name}/graph` | the `code-graph/3` document |
| `GET` `PUT` | `/api/projects/{name}/config` | project configuration (`config.json`, `{}` when absent) |
| `DELETE` | `/api/projects/{name}` | remove the project folder |
| `GET` | `/api/projects/{name}/problems?lens=` | the `problem-report/1` of a project (see `docs/problem-report-format.md`); lenses `data-oriented`, `structure`, `dead-code`, `data-vault` |
| `GET` | `/api/audit/rules` | the rules of every lens, with their codes |
| `GET` | `/api/layouts`, `/api/filters`, `/api/styles` | placements, filters and styles of the viewer (`{id, name, description}`), by name |
| `GET` `PUT` `DELETE` | `/api/layouts/{id}` | one layout as json; `PUT` stores a mapping with a `name` as yaml |
| `GET` `PUT` | `/api/layouts/{id}/yaml` | the yaml text as written (comments kept); `PUT` takes the raw text and refuses invalid yaml |
| same three | `/api/filters`, `/api/styles` | the filters and the styles, kept the same way in `data/filters` and `data/styles` |
| `GET` | `/api/live/{name}/graph` | the graph of the live project, with the revision deltas are counted from |
| `GET` | `/api/live/{name}/source/<path>` | text of a file as the server has it |
| `GET` | `/api/live/{name}/cst/<path>?depth=` | the concrete syntax tree of a file, kept up to date (default depth 64, max 256) |
| `GET` | `/api/live/{name}/node?id=<node id>` | the lines of a node (the whole file for a module): text, byte range, file |
| `GET` | `/api/ws` | WebSocket, see below |
| `GET` | `/api/browse?path=`, `/api/places` | sub-folders of an absolute folder and the places to start from (the viewer's file explorer) |
| `POST` | `/api/parse` | start a parse job: `{root, name?, langs?, exclude?, gitignore?, scip?}` → `202 {id, name}`; with `git` (an `https://` address, and `reference?` for a branch or tag) in place of `root`, the repository is cloned (last commit only, with the `git` program) into a temporary folder that is deleted once parsed: only the graph is kept; with `database` (and `password?`), the data model of a database is read instead (see below) |
| `GET` | `/api/jobs`, `/api/jobs/{id}` | job status (`running` / `done` / `failed`) and log |
| `GET` | `/api/projects/{name}/files/<path>.json` | other json documents of the project (such as presets) |
| `GET` `POST` | `/api/plugins` | the languages the parser knows; `POST` a zip archive to add one while the server runs |
| `GET` `PUT` `DELETE` | `/api/plugins/{id}` | one language and its manifest; replace it; remove it (or restore the default it replaced) |
| `GET` | `/api/plugins/{id}/archive` | the zip archive of a language |
| `GET` | `/api/health`, `/` | liveness, list of endpoints |
| `GET` | `/api/auth/me` | whether one signs in, who the caller is and what they may do |
| `POST` | `/api/auth/setup` | creates the first administrator: `{name, password, code?}`, once |
| `POST` | `/api/auth/password` | signs in with an account of the server: `{name, password}` |
| `GET` | `/api/auth/login`, `/api/auth/callback` | the sign-in with the identity provider |
| `POST` | `/api/auth/guest`, `/api/auth/logout` | a guest session; the end of a session |

Errors are `{"detail": message}`. A space runs one parse at a time (`409` otherwise); a relative `root` is resolved from
the working directory of the server. It answers the local names and those of `--allow-host` and `--public-url`, and
refuses a request that changes something on behalf of another site. The sources of a project are only read.

## Authentication and spaces

With `--auth none`, the default, whoever reaches the server is its single local user; it then only listens on this
machine (unless `--allow-unauthenticated`), over the folders given by the flags above.

With `--auth password` the server holds the accounts (`--accounts`, default `data/accounts.json`, bcrypt hashes). The
first visit creates the administrator; a setup code written in the log is asked when the application is published
beyond this machine. `CODE_ANALYZER_ADMIN_NAME` with `CODE_ANALYZER_ADMIN_PASSWORD` or `…_HASH` (and the same with
`USER`) give accounts before the start instead. The administrator chooses their password
freely, another account needs 12 characters. Eight wrong passwords block a name for five minutes.

With `--auth oidc` people sign in with an OpenID Connect provider (`--oidc-issuer`, `--oidc-client-id`,
`CODE_ANALYZER_OIDC_CLIENT_SECRET`, `--public-url`, `--admin <email>`, `--guests`; every one has a `CODE_ANALYZER_*`
variable). The server keeps the tokens; the browser only holds an `HttpOnly` session cookie. Sessions last 12 hours and
are kept in memory.

Each user works in a **space** of their own, `data/spaces/<id>/`: projects, catalogue, layouts, filters, styles,
language plugins, `vault.yaml`, jobs and live sessions. A new space starts from the shipped settings (and the server's
`vault.yaml`); what is in `data/plugins` is shared by all. Nothing of a space is reachable from another, administrators
included. The guests share one space.

| Role | Server folders, databases | Change settings and plugins | Delete or overwrite a project | Projects |
| --- | --- | --- | --- | --- |
| guest | no | no | no | 20, removed after 7 days |
| user | no | yes | yes | 100 |
| administrator | yes | yes | yes | no limit |

Guests and users only fetch git repositories from public addresses.

In the code: the ports `AccountStore` and `IdentityProvider` (`server/port.rs`) with their adapters
`adapter/accounts.rs` and `adapter/oidc.rs`; sessions in
`service/access.rs`; rights in `model/access.rs`; spaces in `service/spaces.rs`, put together in `server/mod.rs`.

## Data models

A project can also be the **data model of a database** rather than code: `POST /api/parse` with
`{"database": "postgres://host:5432/shop", "user": "…", "password": "…"}` (user and password optional, in place of those of the address; a driver after the engine, `postgresql+psycopg://`, is left out) (or `mysql://`, `mariadb://`; a SQLite file as `sqlite:///path/file.db`, `sqlite:///C:/data/file.db`
or simply its path, `C:\data\file.db`, a relative one being found from the working directory of the server). The server reads the catalogue of the
database read-only, never its rows: PostgreSQL through `pg_catalog` (tables, partitioned tables, views, materialized
views, foreign tables, comments, row estimates), MySQL and MariaDB through `information_schema`, SQLite through its
pragmas. The code is in `src/datamodel` (feature `database`, part of `server`), apart from the parsing of code.

The graph is a `code-graph/3` document whose `meta.domain` is `database`: `schema` nodes contain `table` and `view`
nodes, which contain their `column` nodes (attributes `type`, `nullable`, `primaryKey`, `foreignKey`, `unique`,
`default`, `comment`, `position`); every column of a foreign key `references` the column it refers to. The keys a database does not declare (a Data
Vault built by dbt has none) are read from the names of the columns (`src/datamodel/infer.rs`): a column bearing the
name of a unique key of another table (a primary key, a unique constraint or index), with a role before it or not
(`from_position_hk` → `hub_position.position_hk`), or the name of the table before a generic key (`customer_id` →
`customers.id`), of the same type; those references are `heuristic` and their columns `inferredKey` (`fk` on the cards). The catalogue
entry carries the `domain` too, and so do the layouts, filters and styles made for data models (`domain: database`),
so that the viewer offers each kind of project its own views. A project is named after the server, its port and the
database (`localhost-5432-shop`), a SQLite one after its file. The address is kept without its user and password (in
`project.json`, as `database`). Once the database has answered, its login goes to the keyring of the operating system (Windows
Credential Manager, macOS Keychain, the Secret Service on Linux, which needs a running one such as GNOME Keyring or
KWallet), under the address: reading the model again, from the viewer, needs no login in the request. A request that gives
one replaces the stored one; a project that is deleted takes its login with it unless another project reads the same
database. Without a keyring the login is not kept (the job log says so) and is asked again. A data model has no live session.

Each table is also given its part in a Data Vault and its layer, as `vault`, `vaultLayer` and `vaultConfidence`
attributes (`src/graph/vault.rs`), from the name of its schema and the prefix of its name; the viewer keeps what the
parser wrote. The prefixes and layer words are configurable in `data/vault.yaml` (or `--vault-config <file>`), written
with the shipped defaults when missing; `vault.example.yaml` documents them. Restart the server after changing it,
then read the data model again for the attributes to change. The viewer's `data-vault` layout keeps its own patterns
only for graphs made by an older parser.

The tests reading real servers run when `TEST_POSTGRES_URI` and `TEST_MYSQL_URI` name a database they may create
tables in (dropped at the end), e.g. `TEST_POSTGRES_URI=postgres://postgres:pw@localhost/test cargo test --features server datamodel`.

## Live projects

A project is a folder on disk (its location is recorded in `data/projects/<name>/project.json` by the parse).
The first time a client asks for it, the server opens it as a **live project**: every source file is parsed with
[tree-sitter](https://tree-sitter.github.io) and its syntax tree is kept in memory, the folder is watched with
[notify](https://docs.rs/notify), and from then on only what changes is parsed again, from the previous tree
(`Tree::edit` + reparse), before the graph is resolved again from the cached facts. Every change, whether it
comes from the disk, becomes a **delta** broadcast to the clients.

The WebSocket (`/api/ws`) carries JSON text frames, `type` selects the message:

| Client → server | Meaning |
| --- | --- |
| `{type: "subscribe", project}` | follow a project: answered by a `snapshot`, then `delta`s |
| `{type: "unsubscribe", project}` | stop following |
| `{type: "open", project, path}` | ask for the text of a file |

| Server → client | Meaning |
| --- | --- |
| `snapshot {project, revision, graph}` | the whole graph; sent again if deltas were missed or the project was parsed again |
| `delta {project, change: {revision, files, delta: {nodes, removedNodes, edges, removedEdges}}}` | what changed; upsert `nodes`/`edges`, delete the removed ones; ignore a revision not above the snapshot's |
| `file`, `error` | answers |

The language servers (LSP) are the next step: this server would be their client, to ask `rust-analyzer`, `pyright`
or `tsserver` for a finer resolution of the names.
Folders are matched with the root `.gitignore` only when a file appears, whereas the first parse honours all
ignore files.

## Development

`just test-parser`, `just lint-parser` and `just fmt`, from the repository root (`just` lists every recipe).
