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

| Path | Role |
| --- | --- |
| `core/graph` | graph types and queries |
| `core/pipeline` | blocks that turn a graph into what is shown (`blocks/`, `datamodel/`, `registry.ts`) |
| `core/layout`, `core/forces`, `core/cluster`, `core/projects` | placement of nodes and clusters; focus and dependency matrix of the clusters |
| `core/architecture` | folders as boxes and imports added up (the Architecture view, its usages and the interface of a folder, drawn by `ui/architecture`; the flat view of a cluster, drawn by `ui/flat`) |
| `core/render` | three.js drawing: cards, links, labels, shells |
| `core/filters`, `core/layouts`, `core/style` | the three yaml documents of a view |
| `services/` | orchestration: `pipeline`, `placement`, `scene`, `render`, `api`, `live` |
| `ui/` | panels, dialogs, shell |

## Layers

A test on each side fails on a new dependency between layers; the table in the test is where the decision is written.

- **Viewer** (`src/app/architecture.spec.ts`): `core` (the model) knows neither `services` nor `ui`; `services` never
  import `ui`; each part of `core` imports only the parts its row lists (`util` and `graph` at the bottom). Two
  interfaces keep the model clear of what is above it: `NodeMeshes` and `NodeAppearance`.
- **Parser** (`tests/architecture.rs`): each module uses only the ones listed; only `server` knows `server`; in the
  server only `api/` speaks HTTP (`axum`).

## A view

Three independent yaml documents, stored by the server: **layout** (placement), **filter** (what is shown),
**style** (how). Shipped ones are in `apps/code-parser/{layouts,filters,styles}`.

## Contracts

- `docs/graph-format.md`: graph and catalogue.
- `docs/problem-report-format.md`: audit reports.
- `apps/code-parser/README.md`: REST routes and WebSocket messages.
