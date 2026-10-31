# code-transform

Proposes a **data-oriented regrouping** of a [`code-graph/2`](../../docs/graph-format.md): data that is
used together should live together. The result is a variant of the graph, with better cohesion and
modularity, that the viewer opens in its own tab.

```bash
code-transform <graph.json | project folder> [--out data/projects] [--name NAME]
               [--resolution 1.0] [--min-similarity 0.2] [--write-weight 2.0] [--include-heuristic] [--dry-run]
```

From the repository root: `just transform [project] [flags]`.

## How it works

1. **Usage**: the `reads` and `writes` edges give, for each data node (field, variable), the transformations
   (function, method) using it. A write weighs `--write-weight` reads. Accesses matched by name only are left
   out unless `--include-heuristic` is given: on this repository they raise the coupling of the current
   structure from 31 to 81 and blur the groups.
2. **Co-usage graph**: two data nodes are linked by the cosine similarity of their usage vectors, so data
   touched by the same transformations are close. Links under `--min-similarity` are dropped.
3. **Grouping**: [Louvain](https://en.wikipedia.org/wiki/Louvain_method) modularity maximisation on that graph.
   `--resolution` above 1 gives more, smaller groups. Data nothing uses goes to an `Unused` group.
4. **Ownership**: each transformation becomes a method of the group it uses most; transformations using no data
   stay functions when they take part in a call.
5. **Variant graph**: a synthetic `proposed` module with the new types (named after the type that dominates the
   group, or the common words of the data names), their fields and methods, and the `reads`, `writes` and `calls`
   edges remapped. Every moved node keeps its original id in `attrs.from`. The `data-flow` view comes first.

## Reading the report (`transform.json`)

| Metric | Meaning | Better |
| --- | --- | --- |
| `modularity` | Newman modularity of the grouping on the co-usage graph | higher |
| `cohesion` | share of a group's data touched by each transformation using the group (1 = all) | higher |
| `coupling` | times a transformation reaches into one more group than its own | lower |

`before` is the current grouping (each field with its type, each variable with its module), `after` the
proposal. `moved` lists the data leaving its type; `unused` the data nothing reads or writes.

## Limits

- It only proposes a structure: no source code is rewritten.
- It trusts the accesses found by `code-parser`; `--include-heuristic` adds the name-matched ones.
- Type boundaries that exist for other reasons (public API, persistence, layering) are not known to the tool.
