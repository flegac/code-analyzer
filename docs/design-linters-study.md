# Design problems across languages: linters, plugins and the audit

Study of what can be done, in a way that holds for every language, to show the classic design problems in one view. It starts
from what the parser already is (plugins, graph, audit), then looks at what linters and generic tools bring, and ends with a
proposal in steps.

## 1. What the project already gives

| Piece | What it is | What it means for this study |
| --- | --- | --- |
| Language plugin | Data only: a tree-sitter grammar (WebAssembly), queries, conventions; no native code (`plugins/README.md`) | A new language costs no code. Anything added must stay data. |
| `lsp` in `plugin.json` | `languageId`, `documentSelector`, `server.command`: how a client reaches a language server | The parser **describes** the server but never starts it. Running external programs would be a new trust decision. |
| Audit (`src/audit`) | Rules over the `code-graph` that write `problem-report/1`; notions `hierarchy` (`ARC`) and `data-oriented` (`DOP`) | The viewer already shows any notion: "a new notion is a new prefix and a list of rules". |
| Policy of the audit | A rule is kept only when what it finds is an error that can be corrected: no dead code, no size for its own sake | This is the filter to apply to linters too: most of their rules are style or bugs, not design. |

The common view across languages therefore already exists: the graph is the same for all of them, and `problem-report/1` is the
only thing the viewer reads. The question is where new findings come from.

## 2. Three families of sources

### 2.1 Computed from the graph (and the syntax trees we already have)

Language independent by construction. Existing: import cycles (`ARC001`), parts holding or importing too much (`ARC002`,
`ARC004`), deep inheritance (`ARC003`), data written from another type (`DOP001`). Candidates that need nothing external:

- **Dependency against the main direction** (`ARC005`): between two sibling clusters, a use that goes against the way most uses
  go. The viewer now colours these links; on `code-analyzer` only 2 of 1308 go the wrong way (`facts` → `lang.id`, 1 use against
  19), which is exactly the kind of finding a rule should list. Weight from how rare the minor way is and from the uses involved.
- **Instability / abstractness** (Martin): `Ce / (Ca + Ce)` per cluster; a stable cluster that depends on an unstable one.
- **Layer contracts**: a declared order of layers (a small yaml next to the layouts) and the uses that break it. What
  `import-linter`, `dependency-cruiser` and ArchUnit do per language, done once on the graph.
- **Cohesion** (members that share no field) and **feature envy** (an operation that uses another type's data more than its own).
- **Per-function metrics from the syntax tree**: cyclomatic complexity, nesting depth, parameter count, length. A plugin only
  has to say which node kinds are functions and which are branches (two more captures in its queries); the metric code is
  written once. This is what `lizard` does with a hand-written reader per language; here the tree-sitter grammars already exist.
- **History-based** (git): files that change together without importing one another (hidden coupling), and hotspots (churn ×
  complexity). Language independent, but needs the repository, not only the graph.

### 2.2 Language-agnostic tools

- `lizard`: complexity, length, parameter count, clones, for many languages (cpp, java, csharp, javascript, python, ruby, php, swift,
  scala, go, lua, rust, typescript, among others). Overlaps with what 2.1 can compute; useful as a reference to check thresholds.
- `jscpd`: copy-paste detection (Rabin-Karp) on 150+ formats. Duplication is the one classic problem the graph cannot see;
  it needs tokens. It could also be done in the parser by hashing token windows of the syntax trees.
- `semgrep`: patterns written once for several languages; good for project-specific rules ("this layer never calls that one"),
  and it writes SARIF.

### 2.3 The linter of each language

Ruff and ESLint (through `@microsoft/eslint-formatter-sarif`), `semgrep` and `golangci-lint` can write **SARIF 2.1.0**, the OASIS
standard for results of static analysis. Clippy writes the compiler's JSON diagnostics, and the JVM and C/C++ tools (PMD,
SpotBugs, Checkstyle, cppcheck, clang-tidy) write XML or JSON, with converters to SARIF (not checked here, to be confirmed per
tool). What they find is mostly style and bugs. The part that is design is a short list, and it exists in every language under
different names: cycles (`import/no-cycle`, pylint `cyclic-import`), complexity, too many parameters, too many members or branches,
a god class, deep nesting. That list is the intersection to keep.

LSP gives a second channel: `textDocument/publishDiagnostics`, and the pull model of LSP 3.17 (`textDocument/diagnostic`,
`workspace/diagnostic`). Every plugin could already say how its server starts. But diagnostics carry one free-text `code` and four
severities, with no rule taxonomy, and servers need to index the project first; it suits compile and type errors, not design.

## 3. Where a linter result lands in the graph

A SARIF result has `ruleId`, `level` (`note`, `warning`, `error`) and a `physicalLocation` (file, start and end line). The digest
already knows, for every node, its file, `line` and `endLine`. The mapping is then:

1. normalise the path (relative to the project root; one root per project in a monorepo);
2. take the **smallest node whose span holds the region**: a function for a complexity warning, the module for a file-level one;
3. a cycle or layer result names two locations: a **link** finding between the two nodes.

Results that fall in no node (generated code, tests, external code) are dropped, as the audit does today.

## 4. The step that makes it generic: a canonical category

If each tool's rule ids reached the viewer, the view would be one list per language. Instead a **catalogue maps `(tool, ruleId)` to a
category** of ours, and only mapped rules become findings; the rest is dropped, like unmapped rules are dropped by the audit policy.

| Category | Examples of rules mapped to it |
| --- | --- |
| `complexity` | ruff `C901`, ESLint `complexity`, clippy `cognitive_complexity`, lizard CCN |
| `size` | ruff `PLR0913` / `PLR0915`, ESLint `max-params`, `max-lines-per-function`, clippy `too_many_arguments`, `too_many_lines` |
| `coupling` | ESLint `import/no-cycle`, pylint `cyclic-import`, import-linter contracts |
| `duplication` | jscpd, lizard `-Eduplicate`, PMD CPD |
| `nesting` | ESLint `max-depth`, clippy `excessive_nesting` |

The ids above are examples to be checked against each tool's current catalogue when the mapping is written; the point is that the
catalogue is **data** (a yaml per tool, like `layouts` and `styles`), so adding a rule or a tool needs no code, in the spirit of the
plugins. Each finding keeps its origin (`source: { tool, ruleId }`) so the viewer can say which linter said it.

The weight comes from the tool's level for rules with no measure, and from a ramp on the measured value when there is one (CCN 10
→ 0, 30 → 1), as `ramp` already does in the audit.

## 5. Options

| | A. Rules in the parser (2.1) | B. Ingest SARIF | C. Run the linters from the server | D. LSP diagnostics |
| --- | --- | --- | --- | --- |
| Needs the tool installed | no | by whoever produces the file | on the server | on the server |
| Same result for every language | yes, by construction | by the catalogue (4) | by the catalogue | weak |
| Fits "a plugin is data" | yes | yes | no: runs programs | no: runs servers |
| New findings the graph cannot see | few (duplication, history aside) | all the tools bring | same | few design ones |
| Cost | the rule and its tests | an endpoint, a parser of SARIF, the catalogue | B plus processes, timeouts, trust | heaviest |

## 6. Proposal

1. **Now, option A**, in the order of value for the effort: `ARC005` (against the main direction, already measured by the
   viewer; the rule moves it to the parser so that it enters the report and the table of problems); then metrics per function
   from the syntax tree (`complexity`, `size`, `nesting`) with two captures per plugin.
2. **Then option B**: a `lint-report/1` import: `POST /api/projects/{name}/lint` taking SARIF, plus `code-audit --sarif file`. A new
   notion `quality` (prefix `LNT`) whose findings come from the catalogue of section 4. Nothing in the viewer changes. A script
   per tool (`ruff --output-format sarif`, `eslint -f @microsoft/eslint-formatter-sarif`, `semgrep --sarif`) is the documentation
   of how to produce the file; running them stays outside the parser.
3. **Later, option C only if wanted**, as an opt-in `linters` section of `plugin.json` (command, arguments, output format), run by a
   separate component rather than by the parser, so that the plugin stays data and the parser stays free of external programs.
4. LSP diagnostics are left out for design: they cost most and bring least. They stay interesting for a separate "errors" view.

## 7. Open points

- Thresholds are language dependent (a Rust function of 60 lines is not a Java one); the catalogue holds a threshold per tool and
  per category, and the ramp is defined there.
- Duplication is the one problem that matters in practice and the graph cannot show; `jscpd` through SARIF or a token hash in the
  parser must be chosen.
- A common scale between tools: two linters flagging the same function should not add up. The weight of a node already combines findings
  as `1 - Π(1 - wᵢ)`; the origin (`source`) lets the same category from two tools count once.
- Generated code, vendored code and tests: the audit leaves them out already; the same filter applies to imported results.

## Sources

- SARIF 2.1.0, OASIS Standard: <https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html>
- Ruff, `--output-format sarif` (`ruff_linter` source and snapshots on docs.rs)
- ESLint formatter for SARIF: <https://www.npmjs.com/package/@microsoft/eslint-formatter-sarif>
- Language Server Protocol 3.17, diagnostics (push, and pull with `textDocument/diagnostic` and `workspace/diagnostic`)
- lizard: <https://github.com/terryyin/lizard>; jscpd: <https://github.com/kucherenko/jscpd>
