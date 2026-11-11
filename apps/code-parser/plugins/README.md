# Language plugins

A language of the parser is a **plugin**: a folder (or a zip archive) of data, nothing to compile.

```text
my-language/
├── plugin.json        manifest: files, grammar, LSP, conventions, how names and types are read
├── my-language.wasm   the tree-sitter grammar compiled to WebAssembly
└── queries/
    └── my-language.scm  tree-sitter queries: what is a definition, a use of a name, an import...
```

The eight default languages (`python`, `typescript`, `rust`, `java`, `cpp`, `glsl`, `slang`, `sql`) are plugins of this
folder, embedded in the parser (about 17 MB of grammars) and loaded at start-up. More are added while the server runs:

```bash
cd my-language && zip -r ../my-language.zip .
curl -X POST --data-binary @../my-language.zip http://127.0.0.1:4201/api/plugins
```

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/plugins` | the languages: id, name, version, extensions, LSP, `builtin`, `enabled` |
| `GET` | `/api/plugins/{id}` | the same with the manifest and the list of files |
| `POST` | `/api/plugins` | adds a plugin from its zip archive (`201`), or replaces the one of the same id |
| `PUT` | `/api/plugins/{id}` | replaces a plugin; the archive has to be that plugin (`400` otherwise) |
| `DELETE` | `/api/plugins/{id}` | removes an added plugin; for a default language that was replaced, restores the embedded one |
| `GET` | `/api/plugins/{id}/archive` | the zip archive of a plugin, to carry it to another server |

An invalid plugin (unreadable manifest, grammar that does not load, query that does not compile) is refused with the
reason (`400`); one that claims an extension or a name another plugin has is a `409`. Plugins added at run time are
kept in the `--plugins` folder (`data/plugins`) and loaded again at the next start. Files already parsed keep the
language they were read with: a project is parsed again to use a new plugin.

## Grammar

`grammar.wasm` is built from the grammar's sources with the tree-sitter CLI:

```bash
tree-sitter build --wasm --output my-language.wasm path/to/tree-sitter-my-language
```

`grammar.variants` gives another grammar to some extensions (TSX next to TypeScript). Grammars are loaded per thread
by the WebAssembly runtime of tree-sitter, so a plugin never runs native code.

## Manifest (`plugin.json`)

| Key | Meaning |
| --- | --- |
| `id`, `name`, `version`, `description`, `aliases` | identity; the id and the aliases are what `--lang` and requests call the language |
| `files` | `extensions`, `names` (whole file names), `excludeSuffixes` (`.d.ts`) |
| `grammar` | `wasm`, `name`, `variants: [{extensions, wasm, name}]` |
| `lsp` | `languageId`, `documentSelector` (LSP `DocumentFilter`s) and `server` (`command`, `args`, `transport`, `initializationOptions`): how a Language Server Protocol client reaches the language |
| `conventions` | `selfNames` (`self`, `this`), `mutators` (methods that write their receiver), `implicitThis`, `globalScope`, `constantName` (regex) |
| `module` | how a path becomes a module id: `strategy` (`path`, `rust-cargo`), `stripSuffixes`, `separator`, `indexFiles`, `keepExtension` |
| `resolution` | the import conventions the resolver applies: `generic`, `python`, `typescript`, `rust`, `java`, `c-include`, `sql` |
| `extraction` | below |
| `tests` | how tests are recognised, marked `test` in the graph: `paths` (regexes on file paths: the file, its module and everything it defines are tests), `names` (`{kind, pattern}` on the names of definitions), `markers` (regexes on the attribute or decorator lines above a definition: `#[test]`, `@Test`). Whatever a test holds is a test |

`extraction` says how the syntax tree becomes facts:

| Key | Meaning |
| --- | --- |
| `queries` | the query files; the captures are listed below |
| `names` | how a name is read from an expression: `leaf` kinds, `member` (`object.property` with its fields), `path` kinds and `pathName` (field holding the last segment), `created` (`new T`), `unwrap` (`a[0]`, `(a)`) |
| `types` | how a type name is read: `leaf`, `path`, `wrapper` (`List<T>`) |
| `patterns` | destructuring: `leaf`, `defaulted`, `skip` |
| `declarators` | C-like declarators: `leaf`, `wrapper`, `callable` |
| `imports` | nested imports (`use a::{b, c}`): `list`, `scoped`, `aliased`, `wildcard`, `own`, `separator` |
| `ignore`, `ignoreReferences` | kinds whose content yields nothing / no use of a name. `kind`, `parent>childKind`, `parent.field` (`*.field` for any parent) |
| `trimNames` | characters removed from the start of member names (`#`) |
| `processors` | built-in processors, by name, for what queries cannot say. Today `sql` (aliases of tables, columns, procedure headers) |

Resolution (`resolution`) and processors are the two places where a plugin refers to code of the parser: they are
named, not provided, so a plugin stays data.

## Queries

A query file is plain tree-sitter query syntax. Captures:

| Capture | Meaning |
| --- | --- |
| `@def.<kind>` + `@name` | a definition: `class`, `interface`, `enum`, `field`, `variable`, `constant`, `function`, `method`, `symbol`, or `callable` (a method inside a type, a function elsewhere) |
| `@typeref` | the declared type of the definition of the pattern, or a type used in the enclosing scope |
| `@ref.read`, `@ref.write`, `@ref.call` | a use of a name, with optional `@recv` and `@name`; `@ref.rest` for what no other capture explains |
| `@local`, `@local.pattern`, `@bind`, `@skip` | names bound in a function, names assigned, nodes that are no use of a name |
| `@scope` + `@name` | members of the block belong to a type defined elsewhere (`impl Type {}`) |
| `@inherit.extends`, `@inherit.implements` | a base type of the enclosing type |
| `@import` + `@import.module`, `.name`, `.alias`, `.wildcard`, `.default`, `.tree` | imports |

Properties (`(#set! key "value")`) refine a pattern: `attr.<key>`, `scope`, `scope.at`, `parent`, `when`, `qualified`,
`data_only`, `declares_field`, `prefix`, `import.separator`, `import.name_from_module`, `import.member_of_module`,
`import.group`. The reference is the documentation at the top of `src/lang/plugin/engine.rs`.

For one definition, the pattern listed first wins. Run `cargo test check_plugins -- --ignored --nocapture` to see why
an embedded plugin is refused, and `TREE=<id> TREE_FILE=<file> cargo test show_tree -- --ignored --nocapture` to print
the syntax tree of a file.

## Tests

`tests/fixtures/<language>/` holds a source file per language and `<file>.facts`, the facts the hand-written extractors
found in it before the plugins replaced them. `src/lang/plugin/tests.rs` compares them with what the plugins extract:
what the plugins find in addition (the index of `a[i]` is now read, the arguments of a C++ initializer list...) is
listed there on purpose.
