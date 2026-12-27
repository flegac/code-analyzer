# Architecture

A map to find the right files. Behaviour is described in the READMEs.

```
folder ── walk ── lang ── facts ── resolve ── graph.json ─┐
database ── datamodel (introspect, infer) ────────────────┤
                                                          server ── REST / WebSocket ── viz
```

## apps/code-parser/src

| Path | Role |
| --- | --- |
| `lib.rs`, `main.rs`, `bin/` | parse entry point; CLI, `code-audit`, `code-parser-server` |
| `graph.rs`, `graph/` | the `code-graph/3` types, builder, Data Vault reading (`vault.rs`) |
| `lang/` | plugin registry, query engine, signatures; `plugins/` holds the languages |
| `resolve/`, `scip/`, `library/` | linking names to definitions; external libraries |
| `walk/`, `projects/` | file discovery, sub-project detection |
| `incremental/` | live reparse and deltas |
| `audit/` | rules engine and lenses (`rules/`), report, digest |
| `datamodel/` | database schema to graph (read-only) |
| `server/` | `model`, `port`, `adapter` (files, sqlite, yaml, git, keyring, OpenID Connect), `service`, `api` |
| `server/…/access`, `spaces` | sessions, rights, and one set of services per user |

## apps/viz/src/app

One folder per domain, bottom up; `app.ts` assembles them.

| Domain | Role |
| --- | --- |
| `shared` | utilities (`util`), generic components (`ui`), help texts |
| `graph` | the graph read from the server and its queries |
| `analysis` | design problems, highlights, metrics, reports |
| `views` | what a view is: the settings (`model`), the pipeline that turns a graph into what is shown, with its blocks and yaml documents (`operations`), its panels |
| `layout` | where things are: `placement` (and its `forces`), `clusters` (tree, focus, matrix) and their `spheres` |
| `scene` | the 3D drawing (`nodes`, `links`, `labels`, `clusters`), camera and interaction |
| `architecture` | the views drawn in 2D: folders as boxes, usages, interface, flat view of a cluster |
| `workspace` | projects and imports, server and sign-in, source code (`editor`) |
| `shell` | menus, panels, actions, shortcuts |

Inside a domain, the technical layers it needs: `model` (data and its rules), `operations` (pure computations),
`services` (state and orchestration), `ui` (components). A domain or a part with few files stays flat.

## Layers

A test on each side fails on a new dependency between layers; the table in the test is where the decision is written.

- **Viewer** (`src/app/architecture.spec.ts`): pure code (`model`, `operations`) knows neither `services` nor `ui`;
  `services` never import `ui`; the pure code of a domain imports only the domains its row lists. The services and
  components of the domains read one another. Two interfaces keep the graph clear of what draws it: `NodeMeshes` and
  `NodeAppearance`.
- **Parser** (`tests/architecture.rs`): each module uses only the ones listed; only `server` knows `server`; in the
  server only `api/` speaks HTTP (`axum`).

## A view

Three independent yaml documents, stored by the server: **layout** (placement), **filter** (what is shown),
**style** (how). Shipped ones are in `apps/code-parser/{layouts,filters,styles}`.

## Contracts

- `docs/graph-format.md`: graph and catalogue.
- `docs/problem-report-format.md`: audit reports.
- `apps/code-parser/README.md`: REST routes and WebSocket messages.
