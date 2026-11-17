# `problem-report/1`

What an **audit** of a `code-graph/3` finds wrong in its design, in a form any viewer can read. The audit lives in the parser
crate (`code_parser::audit`: a rules engine, the rules of each lens, the report) and knows nothing of how the graph was
parsed nor of how the report is shown. The viewer measures nothing: it asks for a report and shows it.

Where it comes from:

- `code-audit <graph.json | project folder> --lens structure [--external] [--tests] [--out report.json]`
- `GET /api/projects/{name}/problems?lens=data-oriented|structure|dead-code|data-vault[&external=true]` (the server audits the graph of the project)
- `GET /api/audit/rules`: the catalogue of the rules of every lens, with no project
- `GET /api/projects/{name}/report[?perRule=100&external=true]`: the findings of every lens as one `problem-digest/1` (data, for a viewer to rank, filter and write up); see below

## Lenses and codes

A **lens** is a reading of the code with the rules that tell what is wrong in it. Its rules have **codes** that start with
the prefix of the lens and are never reused:

| Lens          | Prefix | Judges                                                                          |
| --------------- | ------ | ------------------------------------------------------------------------------- |
| `data-oriented` | `DOP`  | data belongs to the type that holds it: data written from outside its type      |
| `structure`     | `ARC`  | architecture: import cycles, parts that hold or import too much, deep inheritance, uses against the main direction |
| `data-vault`    | `DV`   | the design of a Data Vault (a database's data model, its hubs, links and satellites told by the prefixes of their names): satellites of several parents or of none, links of fewer than two hubs or on links, hubs with references, satellites without history, the vault depending on staging or the marts |

A rule is kept only when what it finds is an error that can be corrected: no rule counts what is merely big, used or unused
(dead code, hubs and utilities are not design errors, and cannot be told from entry points and public API). Codes of the rules
removed are not reused.

| Code     | Finds                                                                                   |
| -------- | --------------------------------------------------------------------------------------- |
| `ARC001` | files that import one another (one finding per cycle, with its shortest loop and the cheapest import to cut) |
| `ARC002` | a file, folder or type that holds too much (with its makeup, its largest members and the groups it splits into) |
| `ARC003` | a chain of four inheritance levels or more (with the chain)                              |
| `ARC004` | a file that imports many files (with the folders they are in)                            |
| `ARC005` | uses (imports, calls, reads, writes...) from a folder to a folder beside it that mostly uses the other way (with the uses to move) |
| `ARC006` | a file with many lines (200 or fewer is fine, 1000 or more is the worst), with its largest members |
| `DOP001` | fields written by operations of another type and another file (with who writes what)     |
| `DV001`  | a satellite that refers to several hubs or links: a link not modelled (with its parents) |
| `DV002`  | a satellite that refers to no hub nor link                                               |
| `DV003`  | a link holding the key of fewer than two hubs                                            |
| `DV004`  | a link that refers to another link                                                       |
| `DV005`  | a hub that refers to another table of the vault                                          |
| `DV006`  | a table of the vault that refers to a satellite                                          |
| `DV007`  | a satellite without history: no load date, or its parent key unique                      |
| `DV008`  | a satellite holding a hash key of its own, leading to no parent                          |
| `DV009`  | a hub or link without primary key nor unique column                                      |
| `DV010`  | a table of the vault that refers to staging, landing or a mart, or the raw vault to the business vault |
| `DV011`  | a hub no satellite nor link refers to                                                    |

The `data-vault` lens reads the references read from the names of the columns too (a data model often declares none),
a finding resting only on them weighing 0.85 of what it would.

A new lens is a new prefix and a list of rules in `src/audit/rules/`; the viewer needs no change to show it.

## The document

```json
{
  "schema": "problem-report/1",
  "lens": "structure",
  "graph": { "name": "sim-engine", "revision": "8c503e48", "generatedAt": "2026-11-01T17:15:08Z" },
  "generator": { "name": "code-parser", "version": "0.1.0" },
  "rules": [
    {
      "code": "ARC001",
      "title": "Import cycle",
      "summary": "Files that import one another, directly or through others.",
      "why": "Parts in a cycle cannot be understood, tested or changed one without the others.",
      "weight": "A cycle of two files 0.6, each further file adds 0.1 (1 at five).",
      "needs": "Imports in the graph.",
      "fix": "Cut the loop at the import named as the cheapest.",
      "ignore": "Almost never.",
      "appliesTo": "both"
    }
  ],
  "findings": [
    {
      "code": "ARC001",
      "weight": 0.6,
      "level": "high",
      "subject": { "kind": "node", "id": "a.m" },
      "message": "2 files import one another. Shortest loop: `src/a.py` → `src/b.py` → `src/a.py`. Cheapest import to cut: `src/b.py` → `src/a.py` (1 use).",
      "involves": [{ "id": "a.m", "role": "in the cycle" }, { "id": "b.m", "role": "in the cycle" }]
    },
    { "code": "ARC001", "weight": 1.0, "level": "critical", "subject": { "kind": "link", "source": "a.m", "target": "b.m", "edge": "imports" }, "message": "part of the shortest import loop" }
  ],
  "measures": {
    "nodes": { "a.m": 0.8, "b.m": 0.5 },
    "links": [{ "source": "a.m", "target": "b.m", "weight": 1.0 }]
  },
  "summary": { "nodes": 4942, "links": 6533, "findings": 3, "byLevel": { "high": 1, "critical": 2 }, "byCode": { "ARC001": 3 } }
}
```

- **`rules`**: the catalogue of the rules that ran. Every text is written for the person reading the report: what the rule
  detects (`summary`), why it is a problem (`why`), how the weight grows (`weight`), what the graph must hold for the rule
  to see anything (`needs`), how to correct it (`fix`), when it is fine to leave it (`ignore`), and what it applies to (`nodes`, `links` or `both`). A viewer shows these as they are.
- **`findings`**: one per thing a rule found, **heaviest first**. `weight` is from `0.0` (correct) to `1.0` (a problem);
  `level` names it: `low` below 0.25, `medium` below 0.5, `high` below 0.75, `critical` from 0.75. The `subject` is a node
  (`id`) or a link (`source` uses `target`, by `edge` kind), and `message` says what is wrong in explicit terms (names, places, counts). `involves` lists the other nodes of the problem with the part each plays (the files of a cycle, the operations that write a field), and a node in it takes half the weight of the finding. A finding under 0.02 is not kept.
- **`measures`**: the weight of every node and link that has one; what is not listed is correct (0.0). The weight of a node
  or link is its findings put together so that it never passes 1: `1 - Π(1 - wᵢ)`, so two findings of 0.5 make 0.75. A node also
  takes half the weight of its worst link, which is why a node can weigh something without a finding of its own.
- **`summary`**: counts, for a header or a dashboard.

Nodes of libraries (`origin: external`) are left out of the audit unless asked for: nobody owns them. So are the tests (test
folders, spec and test files) and the links the parser guessed from a name alone (`confidence: heuristic`): a rule does not judge on a guess.

## Rules as data

A rule is a catalogue entry and a check (`FnRule`, or anything that implements `Rule`). The engine runs the rules of a lens,
stamps every finding with the code of its rule, sorts, measures and summarises. Add a rule: write its entry and its function,
give it the next code of the lens, and add a test: the catalogue test checks that every rule is documented and that codes
are unique and carry the prefix.

## The digest (`problem-digest/1`)

`code_parser::audit::digest` merges the reports of every lens into one document made for a viewer that wants to rank, filter and
word the problems itself; it writes no text.

```json
{
  "schema": "problem-digest/1",
  "project": { "name": "sim-engine", "revision": "8c503e48", "generatedAt": "2026-11-01T17:15:08Z", "languages": ["python", "rust"] },
  "audited": { "nodes": 8291, "links": 16058 },
  "lenses": ["data-oriented", "structure"],
  "rules": [{ "code": "ARC004", "lens": "structure", "title": "Imports a lot", "summary": "...", "why": "...", "weight": "...", "fix": "...", "ignore": "...", "count": 57, "worst": 1.0 }],
  "findings": [{ "code": "ARC004", "lens": "structure", "weight": 1.0, "level": "critical", "subject": { "kind": "node", "id": "a.m" }, "message": "imports 42 files: 8 in `pkg.core`, ..." }],
  "nodes": { "a.m": { "kind": "module", "file": "src/a.py", "line": 1, "endLine": 340, "usedBy": 3, "uses": 42 } }
}
```

- `rules`: the rules that found something, heaviest first, with how many findings they made **in all** (`count`) and the weight of the worst.
- `findings`: the heaviest `perRule` findings of every rule (default 100, at most 1000), heaviest first; the others are only counted in `rules`.
- `nodes`: what is known of every node a finding is about, or a link's ends: its place in the code, how many nodes use it (`usedBy`) and how many
  it uses (`uses`, hierarchy links left out).
