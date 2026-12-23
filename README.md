# Code Analyzer

Parses a code base (or the schema of a database) into a graph of its **data** (fields, variables) and
**transformations** (functions, methods) and explores it in 3D.

| Path | Role |
| --- | --- |
| `apps/code-parser` | Rust: parser (Python, TypeScript/JavaScript, Rust, Java, C/C++, GLSL, Slang, SQL), audit and REST server |
| `apps/viz` | Angular 3D viewer: catalogue of graphs, one tab per open graph |
| `deploy` | Docker deployment |
| `data` | Local state: catalogue, parsed projects, settings (not committed) |

## Getting started

Install [just](https://just.systems), then:

```bash
just setup    # everything else: toolchains and dependencies (Linux and Windows)
just viz      # the server and the viewer, on http://localhost:4200
```

Every task is a recipe of the [justfile](justfile): run `just` to list them. Local settings (such as the database
`just db` starts) go in a `.env` file: see [.env.example](.env.example).

## Documentation

| Document | Contents |
| --- | --- |
| [docs/user-guide.md](docs/user-guide.md) | the viewer, parsing options, project files |
| [docs/architecture.md](docs/architecture.md) | where things are, and the layers |
| [docs/graph-format.md](docs/graph-format.md) | the `code-graph/3` exchange format |
| [docs/problem-report-format.md](docs/problem-report-format.md) | the audit reports |
| [apps/code-parser/README.md](apps/code-parser/README.md) | the parser, the REST API, database import |
| [apps/code-parser/plugins/README.md](apps/code-parser/plugins/README.md) | adding a language |
| [apps/viz/README.md](apps/viz/README.md) | the viewer's internals and keys |
| [deploy/README.md](deploy/README.md) | deployment |
| [AGENTS.md](AGENTS.md) | working with coding agents |
