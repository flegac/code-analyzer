# python-parser

Parses a Python source tree with tree-sitter and writes the graphs read by `apps/viz`.

```bash
uv run python-parser <source-root> --name <project> --out <projects-dir>
```

Writes to `<projects-dir>/<project>/`:

- `relation.json`: module -> imported modules (`a.b`) and symbols (`a.b::name`)
- `classes.json`: class (`a.b::Class`) -> methods (`a.b::Class/method`)
- `nodes/category.text.json`: kind of every node (Module, Class, Method, Function, Constant, Other)
- `nodes/lines.number.json`: line count of every module
- `config.json`: viewer manifest, only created when missing so hand-written filters are kept
