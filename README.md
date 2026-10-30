# Code Analyzer

Parses a code base into a dependency graph and explores it in 3D.

| Path | Role |
| --- | --- |
| `apps/parser` | Python parser (tree-sitter / libcst) producing `relation.json`, `classes.json` and node data |
| `apps/viz` | Angular 3D viewer of the generated graphs |
| `apps/editor` | Electron + WebGL code editor (experimental) |
| `data/projects` | Parsed projects, shared by the parser (output) and the viewer (input) |

## Requirements

[just](https://just.systems), [uv](https://docs.astral.sh/uv/) and [bun](https://bun.sh) (override with `just pm=npm ...`).

## Usage

```bash
just setup              # install every app
just parse              # parse this repository into data/projects/code-analyzer
just viz                # serve the viewer on http://localhost:4200/?project=code-analyzer
just demo               # parse, then serve
just build              # build every app
just check              # run the tests
just parse my-app path/to/src   # parse another project
```

## Project format

A project lives in `data/projects/<name>/`:

- `relation.json`: adjacency list of the graph to explore, `{ "a": ["b", "a.x"], "b": [] }`
- `config.json`: `relation` (file to display), `preset`, `nodeValues` (data files to load) and `filter`
- `nodes/<label>.<number|text>.json`: values attached to nodes (`number` drives node size, `text` the grouping)
- `presets/<name>.preset.json`: physics and visual settings

`filter` selects and excludes nodes before display:

```json
{
  "filter": {
    "selected": ["@core", "my.pkg.*"],
    "excluded": ["@stdlib"],
    "groups": { "stdlib": ["typing", "dataclasses"], "core": [] }
  }
}
```

Each entry is an exact id (`a.b.c`), a prefix (`a.b.*`), a suffix (`*.b.c`) or a reference to a group (`@name`).
`selected` defaults to everything when empty and `excluded` wins over `selected`.
