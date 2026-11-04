# `problem-report/1`

What an **audit** of a `code-graph/3` finds wrong in its design, in a form any viewer can read. The audit lives in the parser
crate (`code_parser::audit`: a rules engine, the rules of each notion, the report) and knows nothing of how the graph was
parsed nor of how the report is shown. The viewer measures nothing: it asks for a report and shows it.

Where it comes from:

- `code-audit <graph.json | project folder> --notion usage [--external] [--out report.json]`
- `GET /api/projects/{name}/problems?notion=data-oriented|hierarchy|usage[&external=true]` (the server audits the graph of the project)
- `GET /api/audit/rules`: the catalogue of the rules of every notion, with no project
- `GET /api/projects/{name}/report[?perRule=100&external=true]`: the findings of the three notions as one `problem-digest/1` (data, for a viewer to rank, filter and write up); see below

## Notions and codes

A **notion** is a reading of the code with the rules that tell what is wrong in it. Its rules have **codes** that start with
the prefix of the notion and are never reused:

| Notion          | Prefix | Judges                                                                          |
| --------------- | ------ | ------------------------------------------------------------------------------- |
| `data-oriented` | `DOP`  | data and the operations on it gathered; data without an owner; dead data        |
| `hierarchy`     | `ARC`  | architecture: import cycles, parts that hold or import too much, deep inheritance |
| `usage`         | `USE`  | who uses whom: hubs, nodes using too much, dead code, calls in circles          |

A new notion is a new prefix and a list of rules in `src/audit/rules/`; the viewer needs no change to show it.

## The document

```json
{
  "schema": "problem-report/1",
  "notion": "usage",
  "graph": { "name": "sim-engine", "revision": "8c503e48", "generatedAt": "2026-11-01T17:15:08Z" },
  "generator": { "name": "code-parser", "version": "0.1.0" },
  "rules": [
    {
      "code": "USE004",
      "title": "Calls in a cycle",
      "summary": "Operations that call one another, directly or through others.",
      "why": "Mutual dependency: the operations cannot be understood or changed apart.",
      "weight": "A cycle of two 0.5, each further member adds 0.05 (0.9 at most). Every call inside the cycle is 0.6.",
      "needs": "Calls in the graph.",
      "appliesTo": "both"
    }
  ],
  "findings": [
    {
      "code": "USE004",
      "weight": 0.6,
      "level": "high",
      "subject": { "kind": "link", "source": "a.m::f", "target": "a.m::g", "edge": "calls" },
      "message": "closes a cycle of calls"
    },
    { "code": "USE001", "weight": 0.81, "level": "critical", "subject": { "kind": "node", "id": "a.m::hub" }, "message": "used by 34 nodes" }
  ],
  "measures": {
    "nodes": { "a.m::hub": 0.81, "a.m::f": 0.5 },
    "links": [{ "source": "a.m::f", "target": "a.m::g", "weight": 0.6 }]
  },
  "summary": { "nodes": 8291, "links": 16058, "findings": 2622, "byLevel": { "low": 226, "medium": 2325, "high": 37, "critical": 34 }, "byCode": { "USE001": 196 } }
}
```

- **`rules`**: the catalogue of the rules that ran. Every text is written for the person reading the report: what the rule
  detects (`summary`), why it is a problem (`why`), how the weight grows (`weight`), what the graph must hold for the rule
  to see anything (`needs`), and what it applies to (`nodes`, `links` or `both`). A viewer shows these as they are.
- **`findings`**: one per thing a rule found, **heaviest first**. `weight` is from `0.0` (correct) to `1.0` (a problem);
  `level` names it: `low` below 0.25, `medium` below 0.5, `high` below 0.75, `critical` from 0.75. The `subject` is a node
  (`id`) or a link (`source` uses `target`, by `edge` kind), and `message` says why in a sentence. A finding under 0.02 is not kept.
- **`measures`**: the weight of every node and link that has one; what is not listed is correct (0.0). The weight of a node
  or link is its findings put together so that it never passes 1: `1 - Π(1 - wᵢ)`, so two findings of 0.5 make 0.75. A node also
  takes half the weight of its worst link, which is why a node can weigh something without a finding of its own.
- **`summary`**: counts, for a header or a dashboard.

Nodes of libraries (`origin: external`) are left out of the audit unless asked for: nobody owns them. The clusters the
data oriented rules speak of are the communities of the uses (Louvain, resolution 1, numbered `c1`, `c2`... from the biggest), the same as
the viewer draws.

## Rules as data

A rule is a catalogue entry and a check (`FnRule`, or anything that implements `Rule`). The engine runs the rules of a notion,
stamps every finding with the code of its rule, sorts, measures and summarises. Add a rule: write its entry and its function,
give it the next code of the notion, and add a test: the catalogue test checks that every rule is documented and that codes
are unique and carry the prefix.

## The digest (`problem-digest/1`)

`code_parser::audit::digest` merges the reports of every notion into one document made for a viewer that wants to rank, filter and
word the problems itself; it writes no text.

```json
{
  "schema": "problem-digest/1",
  "project": { "name": "sim-engine", "revision": "8c503e48", "generatedAt": "2026-11-01T17:15:08Z", "languages": ["python", "rust"] },
  "audited": { "nodes": 8291, "links": 16058 },
  "notions": ["data-oriented", "hierarchy", "usage"],
  "rules": [{ "code": "USE001", "notion": "usage", "title": "Used by very many", "why": "...", "weight": "...", "count": 196, "worst": 1.0 }],
  "findings": [{ "code": "USE001", "notion": "usage", "weight": 0.81, "level": "critical", "subject": { "kind": "node", "id": "a.m::hub" }, "message": "used by 34 nodes" }],
  "nodes": { "a.m::hub": { "kind": "function", "file": "src/a.py", "line": 12, "endLine": 40, "usedBy": 34, "uses": 2 } }
}
```

- `rules`: the rules that found something, heaviest first, with how many findings they made **in all** (`count`) and the weight of the worst.
- `findings`: the heaviest `perRule` findings of every rule (default 100, at most 1000), heaviest first; the others are only counted in `rules`.
- `nodes`: what is known of every node a finding is about, or a link's ends: its place in the code, how many nodes use it (`usedBy`) and how many
  it uses (`uses`, hierarchy links left out).
