# Graph exchange format: `code-graph/2`

One JSON document describes one code base as a typed property multigraph that models
**data** (fields, variables) **and transformations** (functions, methods) and how they relate
(`reads`, `writes`, `calls`...). It is produced by `apps/code-parser` and read by `apps/viz`.

A project lives in `data/projects/<name>/`:

| File | Writer | Role |
| --- | --- | --- |
| `graph.json` | parser | the graph (this document) |
| `config.json` | user | optional viewer manifest: `preset`, `filter` (see README) |
| `presets/<name>.preset.json` | user | optional physics and visual settings |

Legacy projects (`relation.json` + `nodes/*.json`, "v1") are still readable: the viewer converts them
in memory. See [Legacy adapter](#legacy-adapter-v1).

## Document

```jsonc
{
  "schema": "code-graph/2",
  "meta": {
    "name": "code-analyzer",
    "languages": ["python", "rust", "typescript"],
    "root": "C:/Users/me/code-analyzer",          // as given to the parser
    "generator": { "name": "code-parser", "version": "0.1.0" },
    "generatedAt": "2026-10-30T21:00:00Z",         // RFC 3339
    "revision": "a1cbe17"                           // optional, git HEAD when available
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

Node kinds and their role in the data-oriented reading:

| `kind` | Role | Examples |
| --- | --- | --- |
| `module` | container | a file/module, a package directory |
| `type` | container | class, struct, enum, trait, interface (see `attrs.flavor`) |
| `field` | **data** | class attribute, struct field, `self.x` assigned in a constructor |
| `variable` | **data** | module-level variable, constant (`attrs.constant: true`), `static` |
| `function` | **transformation** | free function |
| `method` | **transformation** | function owned by a type |
| `symbol` | unknown | imported name whose definition was not found (usually external) |

Consumers must derive roles from `kind` (above), not from the id.

### Edge

```jsonc
{ "source": "a.b::Cls/run", "target": "a.b::Cls/state", "kind": "writes", "count": 2, "confidence": "heuristic" }
```

| `kind` | From → to | Meaning |
| --- | --- | --- |
| `contains` | container → member | mirrors `parent`; present so graph tools need not special-case it |
| `imports` | module → module / symbol | explicit import |
| `calls` | transformation → transformation / type | invocation (a call to a type is an instantiation) |
| `reads` | transformation → data | the data is read |
| `writes` | transformation → data | the data is assigned or mutated (`+=`, `push`, `append`...) |
| `extends` | type → type | inheritance |
| `implements` | type → type | interface / trait implementation |
| `type_of` | data → type | declared type of a field or variable |

`count` (default 1) is the number of occurrences folded into the edge. `confidence` is `exact`
(default, omitted) when resolved through scopes, imports or a SCIP index, and `heuristic` when
the target was picked by name only (e.g. `obj.x` where the type of `obj` is unknown).

Data flows are paths alternating `writes` and `reads` through a data node: `f --writes--> x <--reads-- g`
means information flows from `f` to `g` through `x`.

### View

A named projection the viewer proposes in its kind panel.

```json
{ "name": "data-flow", "nodeKinds": ["field", "variable", "function", "method"], "edgeKinds": ["reads", "writes", "calls"] }
```

## Identifiers

Ids are opaque strings, but producers **should** follow this readable convention because the
viewer's depth pruning, filter tree and labels split on it:

```
<module path>[::<symbol path>]
module path  = path segments of the file relative to the root, extension removed,
               joined with "."          pkg.sub.mod        src.app.service
symbol path  = nested definitions joined with "/"   Class   Class/method   outer/inner
```

External modules use their import name (`numpy`, `@angular/core`), external symbols
`<module>::<name>`.

## Legacy adapter (v1)

The viewer maps a v1 project to v2 when `graph.json` is absent:

- every id of `relation.json` becomes a node; `kind` comes from `nodes/category.text.json` when present
  (`Module`, `Class`, `Method`, `Function`, `Constant`), otherwise from the id convention above;
- every adjacency becomes an `imports` edge, `classes.json` adjacencies become `contains` edges;
- `nodes/<label>.number.json` / `.text.json` become `attrs.<label>`.

## Catalogue

`apps/viz/scripts/catalog.mjs` scans `data/projects/*` and writes `catalog.json`, the index the viewer's
catalogue panel shows (`just catalog` prints it):

```json
{ "projects": [ { "id": "code-analyzer", "format": "code-graph/2", "name": "code-analyzer",
  "languages": ["python"], "nodes": 120, "edges": 340, "generatedAt": "...", "revision": "a1cbe17" } ] }
```
