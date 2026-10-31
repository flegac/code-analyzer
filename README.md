# Code Analyzer

Parses a code base into a graph of its **data** (fields, variables) and **transformations** (functions,
methods) and explores it in 3D.

| Path | Role |
| --- | --- |
| `apps/code-parser` | Rust executable: parses a folder (Python, TypeScript/JavaScript, Rust) into `graph.json` |
| `apps/code-transform` | Rust executable: proposes a data-oriented regrouping of a parsed graph (`<name>-dop`) |
| `apps/viz` | Angular 3D viewer: catalogue of graphs, one tab per open graph |
| `apps/parser` | Legacy Python parser producing `relation.json` (still readable by the viewer) |
| `apps/editor` | Electron + WebGL code editor (experimental) |
| `data/projects` | Parsed projects, shared by the parsers (output) and the viewer (input) |
| `docs/graph-format.md` | The `code-graph/2` exchange format |

## Requirements

[just](https://just.systems), [Rust](https://rustup.rs) (1.88+), [bun](https://bun.sh) (override with `just pm=npm ...`),
and [uv](https://docs.astral.sh/uv/) for the legacy Python parser.

## Usage

```bash
just setup                  # install every app
just parse                  # parse this repository into data/projects/code-analyzer
just parse ../other-repo    # parse another folder (project named after the folder)
just parse ../repo --name my-name --lang rust,python --exclude 'tests/**'
just api                    # run the REST server alone (http://127.0.0.1:4201)
just viz                    # serve the viewer on http://localhost:4200 (starts the server too)
just open ../other-repo other   # parse under the name `other`, then serve the viewer on it
just demo                   # parse this repository, then serve the viewer
just transform              # propose a data-oriented regrouping of code-analyzer as `code-analyzer-dop`
just check                  # lint and test every app
```

The viewer follows a three-stage workflow, in the side panel (or keys `(`, `é`, `"`):

1. **Catalogue** (📚): the graphs listed by the REST server of `code-parser` (`just api`, also started by `just viz`;
   127.0.0.1:4201, local only, see `apps/code-parser/README.md`); the viewer never reads the files itself. Click a
   graph to open it in a tab. **＋ Parse** opens a popup centred on the screen: browse the machine's folders in a file explorer, tick the
   languages, whether to skip tests or build output and to follow `.gitignore`, then **Run** (nothing to type; the
   project is named after the folder). The graph is added to the catalogue and opened (parsing a name again replaces its graph). Tabs work like an editor's: click to switch, `×` or
   middle click to close, `PageUp`/`PageDown` to cycle. Each tab keeps its pipeline, layout and settings.
2. **Pipeline** (🧪): the blocks applied, in order, to the graph of the tab. Each block can be switched off,
   moved, edited and shows the size of the graph it outputs. Start from one of the views the parser proposes
   (`dependencies`, `data-flow`, `calls`, `data-model`) and add blocks:
   - *filters*: node kinds, edge kinds (and exact links only), select by name (`a.b.*`, `*.c`, `@group`), hide
     external code, minimum degree, minimum link weight, neighbourhood of a node, collapse by depth;
   - *clustering*: detect communities (Louvain, stored in the `cluster` attribute), collapse groups (by module,
     type, kind, file or cluster);
   - *transformations*: regroup data (the data-oriented regrouping of `code-transform`, run in the browser).
   Nodes can still be unticked by hand ("Pick nodes by hand").
3. **Display** (🎨): **↺ Reset render** puts the settings back as when the graph was opened (its preset, else the
   defaults), lays the graph out again from scratch and fits the camera. Then the layout algorithm (force-directed, trees in 4 directions, radial, layers in depth), its
   parameters, and the existing physics, colours, sizes and clustering settings.

Changing a setting redraws only what it affects: link styles, colours, sizes, the node meshes (text, visibility)
or the simulation, once per batch of changes. Links are coloured by kind. A new graph starts with the filters of its first view and a depth collapse of 4.

### Regrouping data (data-oriented design)

`just transform <project>` reads `data/projects/<project>/graph.json` and writes a variant,
`<project>-dop`, plus `transform.json` (metrics before/after, groups, data that moved). Data used by the
same transformations ends up in the same proposed type, which also owns the transformations using it
most. Open the variant in a tab next to the original to compare. The viewer also runs the same algorithm as
the *Regroup data* pipeline block, without leaving the browser. See [apps/code-transform](apps/code-transform/README.md).

### More precise resolution with SCIP

```bash
rust-analyzer scip .                      # or: scip-typescript index, scip-python index
just parse . --scip index.scip
```

## Project format

A project lives in `data/projects/<name>/`:

- `graph.json`: the graph, see [docs/graph-format.md](docs/graph-format.md) (generated, not committed)
- `config.json`: optional, `preset`, `filter` (and `graph` to display another file than `graph.json`)
- `presets/<name>.preset.json`: optional physics and visual settings

Legacy projects (`relation.json`, `nodes/<label>.<number|text>.json`, `config.json` with `relation` and
`nodeValues`) are converted in memory by the viewer. `just parse-py` still produces them.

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
