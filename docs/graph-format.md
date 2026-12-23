# Graph exchange format: `code-graph/3`

One JSON document describes one code base as a typed property multigraph that models
**data** (fields, variables) **and transformations** (functions, methods) and how they relate
(`reads`, `writes`, `calls`...). It is produced by `apps/code-parser` and read by `apps/viz`.

A project lives in `data/projects/<name>/`:

| File | Writer | Role |
| --- | --- | --- |
| `graph.json` | parser | the graph (this document) |
| `config.json` | user | optional viewer manifest: `preset`, `filter` (see [user-guide.md](user-guide.md)) |
| `presets/<name>.preset.json` | user | optional physics and visual settings |

## Document

```jsonc
{
  "schema": "code-graph/3",
  "meta": {
    "name": "code-analyzer",
    "languages": ["python", "rust", "typescript"],
    "root": "C:/Users/me/code-analyzer",          // as given to the parser
    "generator": { "name": "code-parser", "version": "0.1.0" },
    "generatedAt": "2026-10-30T21:00:00Z",         // RFC 3339
    "revision": "a1cbe17",                          // optional, git HEAD when available
    "domain": "data-model"                          // optional: absent for code, `data-model` for a database
  },
  "nodes": [ /* Node */ ],
  "edges": [ /* Edge */ ],
  "views": [ /* View, optional */ ]
}
```

Output is deterministic: nodes sorted by `id`, edges by `(source, target, kind)`.

### Node

```jsonc
{
  "id": "python_parser.project::Project/parse",
  "kind": "method",
  "name": "parse",
  "parent": "python_parser.project::Project",     // null for top-level modules
  "origin": "internal",                            // omitted when internal
  "loc": { "file": "python_parser/project.py", "line": 38, "endLine": 47 },
  "attrs": { "lines": 10, "visibility": "public" }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | unique and stable, see [Identifiers](#identifiers) |
| `kind` | enum | see below |
| `name` | string | short display name |
| `parent` | string \| null | id of the containing node (single source of truth for containment) |
| `origin` | `internal` \| `external` | `external` nodes are referenced but not part of the parsed tree (libraries, std) |
| `loc` | object | source location, 1-based lines, path relative to the parsed root, `/` separators |
| `attrs` | object | free metrics and flags (numbers, strings, booleans); keys are `lowerCamelCase` |

The nodes of tests (test files and folders, test classes, functions and what they hold) carry `attrs.test: true`. What a test is depends on the language: every plugin lists it in its `tests` rules (see `apps/code-parser/plugins/README.md`).

When the code base holds several sub-projects (folders with a `Cargo.toml`, `package.json`, `pyproject.toml`, `setup.py` or `go.mod`), every internal node carries `attrs.project`: the folder of its project relative to the parsed root, or the name of the graph for what sits outside any manifest. A folder holding files of several projects has none. A code base with a single project has no `project` attribute.

Node kinds and their role in the data-oriented reading:

| `kind` | Role | Examples |
| --- | --- | --- |
| `package` | container | a folder of the source tree |
| `module` | container | a source file |
| `class` | container | class, struct |
| `interface` | container | interface, trait, type alias of an object shape |
| `enum` | container | enumeration |
| `field` | **data** | class attribute, struct field, `self.x` assigned in a constructor |
| `variable` | **data** | module-level variable, `static` |
| `constant` | **data** | `const`, `UPPER_CASE` module variable, associated constant |
| `function` | **transformation** | free function |
| `method` | **transformation** | function owned by a type |
| `symbol` | unknown | imported name whose definition was not found (usually external) |

A graph whose `meta.domain` is `database` is the data model of a database, not code, and has kinds of its own:
`schema` (container), `table` and `view` (containers, `attrs.relation`: `table`, `view`, `materialized view`, `foreign
table`; `attrs.comment`, `attrs.rows` when the engine keeps them), `column` (data: `attrs.type`, `nullable`,
`position`, and `primaryKey`, `foreignKey`, `unique`, `default`, `comment` when they apply). Tables and views also carry
`attrs.vault` (`hub`, `link`, `pit`, `bridge`, `satellite`, `other`), `attrs.vaultLayer` (`Landing`, `Staging`, `Raw
Vault`, `Business Vault`, `Information Mart`, `Reference`, `Other`) and `attrs.vaultConfidence` (`schema`, `name`,
`default`): where the part in a Data Vault and its layer came from. Ids are `schema::table/column`; `meta.languages`
holds the engine (`postgres`, `mysql`, `sqlite`) and `meta.root` its address without the user and the password.

External nodes (modules imported from a library, their symbols) carry `attrs.library` (the library: `numpy`,
`@angular/core`, `serde`, `std`) and `attrs.libraryKind` (`standard` for the language's standard library: `os`, `node:fs`,
`std`; `third-party` otherwise).

Consumers must derive roles from `kind` (above), not from the id.

### Edge

```jsonc
{ "source": "a.b::Cls/run", "target": "a.b::Cls/state", "kind": "writes", "count": 2, "confidence": "heuristic" }
```

Edges are **directed**, from the object that uses to the object that is used (`source` → `target`); the viewer draws an arrowhead at the target end.

| `kind` | From → to | Meaning |
| --- | --- | --- |
| `contains` | container → member | mirrors `parent`: the **hierarchy** (folders, files, types, members); present so graph tools need not special-case it |
| `imports` | module → module / symbol | explicit import |
| `calls` | transformation → transformation / type | invocation (a call to a type is an instantiation) |
| `reads` | transformation → data | the data is read |
| `writes` | transformation → data | the data is assigned or mutated (`+=`, `push`, `append`...) |
| `extends` | type → type | inheritance |
| `implements` | type → type | interface / trait implementation |
| `type_of` | data → type | declared type of a field or variable |
| `references` | column → column | data model only: a column of a foreign key and the column it refers to |

`count` (default 1) is the number of occurrences folded into the edge. `confidence` is `exact`
(default, omitted) when resolved through scopes, imports or a SCIP index, and `heuristic` when
the target was picked by name only (e.g. `obj.x` where the type of `obj` is unknown).

Data flows are paths alternating `writes` and `reads` through a data node: `f --writes--> x <--reads-- g`
means information flows from `f` to `g` through `x`.

### Two structures in one graph

- **Hierarchy**: `parent` / `contains` edges, i.e. the tree package → module → class → members, which follows the
  folders and files of the code base.
- **Usage**: every other edge (`imports`, `calls`, `reads`, `writes`, `extends`, `implements`, `type_of`): one object of the
  code uses, calls or modifies another.

The viewer draws them as two families of links that can be shown, colored and weighted independently.

### View

```json
{ "name": "data-flow", "nodeKinds": ["field", "variable", "constant", "function", "method"], "edgeKinds": ["reads", "writes", "calls"] }
```

The parser proposes `dependencies` (default), `structure` (every kind, no usage edge), `usage` (every kind, every usage
edge), `data-flow`, `calls` and `data-model`. An empty `edgeKinds` means "no usage edge": the nodes are shown alone.

## Identifiers

Ids are opaque strings, but producers **should** follow this readable convention because the
viewer's depth pruning, filter tree and labels split on it:

```
<module path>[::<symbol path>]
module path  = path segments of the file relative to the root, extension removed,
               joined with "."          pkg.sub.mod        src.app.service
package id   = the same for a folder   pkg.sub             src.app
symbol path  = nested definitions joined with "/"   Class   Class/method   outer/inner
```

External modules use their import name (`numpy`, `@angular/core`), external symbols
`<module>::<name>`.

## Catalogue

The REST server (`GET /api/projects`) scans `data/projects/*` and lists one entry per project, the index the
viewer's catalogue panel shows:

```json
[ { "id": "code-analyzer", "name": "code-analyzer",
  "languages": ["python"], "nodes": 120, "edges": 340, "generatedAt": "...", "revision": "a1cbe17" } ]
```
