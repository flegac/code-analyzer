# Code Analyzer

Parses a code base (or a database schema) into a `code-graph/3` graph and explores it in 3D.

- `apps/code-parser`: Rust. Parser, audit rules, database introspection, REST/WebSocket server.
- `apps/viz`: Angular (standalone, signals, zoneless) + three.js viewer.
- They talk only through the REST API and the graph format (`docs/graph-format.md`).

`docs/architecture.md` maps the modules: read it when you do not know where a change goes.

## Commands (from the root)

| Need | Command |
| --- | --- |
| Test the parser (optionally one test) | `just test-parser [filter]` |
| Lint the parser | `just lint-parser` |
| Test the viewer (optionally one spec) | `just test-viz [--include src/app/…/x.spec.ts]` |
| Type-check the viewer | `just lint-viz` |
| Everything | `just check`; `just ci` adds the builds |
| Run server + viewer | `just viz` (4200 / 4201); `just dev` also starts the database |

A server may already be running on 4200/4201: check before starting one.

## Rules

- Layering is enforced by tests: `apps/code-parser/tests/architecture.rs`, `apps/viz/src/app/architecture.spec.ts`.
- Parser output stays deterministic.
- Portable across Linux and Windows (paths, justfile recipes).
- `data/` is local state (catalogue, parsed projects, settings).
- Database logins go to the OS keyring.
- Every request runs in the space of its caller: a new route takes its services from that space, and checks the
  rights of the caller when it changes something (`server/api/auth.rs`, `server/model/access.rs`).
- The viewer never changes source files.
- Comments and docs are in English.
- A visible change of the viewer needs a look with `just viz`, not only unit tests.
- `docs/user-guide.md` is long: `grep` it. Skip `target/`, `node_modules/`, `dist/`, `*.wasm`.

## Tests

- Viewer: one spec file costs more to start than to run; add to the spec of the module rather than create another.
- Layout and tree tests settle dozens of cases: give such a `describe` the `SLOW` timeout, and share what several tests compute.

## Skills of this project

In `.agents/skills/`, prefixed `ca-`.

| Skill | When |
| --- | --- |
| `ca-add-api-route` | a REST route or WebSocket message |
| `ca-add-audit-rule` | a design-problem rule (DOP, ARC, USE, DV) |
| `ca-add-language` | a language of the parser |
| `ca-add-view-template` | a shipped layout, filter or style yaml |
| `ca-add-viewer-block` | a pipeline block of the viewer |
| `ca-change-graph-format` | the content of `graph.json` |
