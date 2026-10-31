# Code Analyzer

Parses a code base into a graph of its **data** (fields, variables) and **transformations** (functions,
methods) and explores it in 3D.

| Path | Role |
| --- | --- |
| `apps/code-parser` | Rust executable: parses a folder (Python, TypeScript/JavaScript, Rust) into `graph.json` |
| `apps/code-transform` | Rust executable: proposes a data-oriented regrouping of a parsed graph (`<name>-dop`) |
| `apps/viz` | Angular 3D viewer: catalogue of graphs, one tab per open graph |
| `apps/editor` | Electron + WebGL code editor (experimental) |
| `data/projects` | Parsed projects, written by the parser and served to the viewer by the REST server |
| `docs/graph-format.md` | The `code-graph/3` exchange format |

## Requirements

[just](https://just.systems), [Rust](https://rustup.rs) (1.88+), [bun](https://bun.sh) (override with `just pm=npm ...`).

## Usage

```bash
just setup                  # install every app
just parse                  # parse this repository into data/projects/code-analyzer
just parse ../other-repo    # parse another folder (project named after the folder)
just parse ../repo --name my-name --lang rust,python --exclude 'tests/**'
just api                    # run the REST server alone (http://127.0.0.1:4201)
just viz                    # serve the viewer on http://localhost:4200 (starts the server too)
just transform              # propose a data-oriented regrouping of code-analyzer as `code-analyzer-dop`
just check                  # lint and test every app
just fmt                    # format the Rust sources
just editor                 # run the code editor (experimental)
```

The viewer follows a four-stage workflow, in the side panel (or keys `(`, `é`, `"`, `'`):

1. **Catalogue** (📚): the graphs listed by the REST server of `code-parser` (`just api`, also started by `just viz`;
   127.0.0.1:4201, local only, see `apps/code-parser/README.md`); the viewer never reads the files itself. Click a
   graph to open it in a tab. **＋ Parse** opens a popup centred on the screen: browse the machine's folders in a file explorer, tick the
   languages, whether to skip tests or build output and to follow `.gitignore`, then **Run** (nothing to type; the
   project is named after the folder). The graph is added to the catalogue and opened (parsing a name again replaces its graph). Tabs work like an editor's: click to switch, `×` or
   middle click to close, `PageUp`/`PageDown` to cycle. Each tab keeps its pipeline, layout and settings.
2. **Pipeline** (🧪): the blocks applied, in order, to the graph of the tab. Each block can be switched off,
   moved, edited and shows the size of the graph it outputs. Start from one of the views the parser proposes
   (`dependencies`, `hierarchy` for the folders/files/types tree alone, `usage` for every call, read, write and import,
   `data-flow`, `calls`, `data-model`) and add blocks:
   - *filters*: node kinds, edge kinds (and exact links only), select by name (`a.b.*`, `*.c`, `@group`), hide
     external code, minimum degree, minimum link weight, neighbourhood of a node, collapse by depth;
   - *clustering*: detect communities (Louvain, stored in the `cluster` attribute), collapse groups (by module,
     type, kind, file or cluster);
   - *transformations*: regroup data (the data-oriented regrouping of `code-transform`, run in the browser).
   Nodes can still be unticked by hand ("Pick nodes by hand").
   The graph follows the code on disk: the server watches the folder, parses what changed incrementally and pushes
   the difference, so the open graph updates by itself (the tab bar shows `● live`).
   A **Perspective** picker on top of the pipeline sets the blocks, the type styles and the layout in one click:
   *Data ⇄ operations* (data-oriented), *Data clusters (regrouped)*, *Actual structure* (folders, files, classes,
   members), *Architecture* (imports and inheritance), *Call graph*, *Object model* and *Coupling hotspots*.
3. **Display** (🎨): **↺ Reset render** puts the settings back as when the graph was opened (its preset, else the
   defaults), lays the graph out again from scratch and fits the camera. Then, kept apart:
   - *Types*: colour, shape (sphere, square, diamond, triangle, hexagon, ring) and size of each kind of object
     (package, module, class, interface, enum, field, variable, constant, function, method). Tick or untick
     "tell methods from functions", "fields from variables and constants", "classes, interfaces and enums apart"
     to draw them alike: with data and transformations merged, the view shows the clusters of **data** and the
     **transformations** around them. Nodes can also take the colour of their cluster instead of their type.
   - *Labels*: where nodes crowd, only the labels that fit are drawn (containers and well-connected nodes first,
     the selected node always) and each crowded area gets one label naming it: the package its nodes share, or
     their main names, with the number of nodes it stands for. "Hide overlaps", "Area labels" and the spacing
     can be changed in the settings; zooming in brings the hidden labels back.
   - *Layout*: the algorithm (force-directed, trees in 4 directions, radial, layers in depth) and the physics.
   - *Links*: the hierarchy (folders, files, members) and the usage (calls, reads, writes...) are two families of
     links, shown and coloured separately, with a slider for their relative strength.

Changing a setting redraws only what it affects: link styles, colours, sizes, the node meshes (text, visibility)
or the simulation, once per batch of changes. Links are coloured by kind. A new graph starts with the filters of its first view and a depth collapse of 4.

4. **Editor** (✏️): click a node of the graph (a file, a class, a function...) to read its code in a text editor
   (CodeMirror: highlighting, line numbers of the file, undo). **Check** has the server's parser look for syntax
   problems, which are underlined; **Apply** (or `Ctrl+Enter`) writes the code in place of the node in the file, after
   asking to apply again if problems remain. The write is refused when the code changed meanwhile (edited elsewhere
   or on disk): the panel then offers to reload it. The graph updates by itself once the file is written.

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
