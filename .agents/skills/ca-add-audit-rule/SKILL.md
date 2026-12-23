---
name: ca-add-audit-rule
description: Add or change a design-problem rule of the audit (codes DOP, ARC, USE, DV).
---

1. Pick the lens file in `apps/code-parser/src/audit/rules/`; copy an existing `FnRule` of `structure.rs`.
2. Give it the next code of the lens. Codes are never reused.
3. Fill every text field (title, summary, why, weight, needs, fix, ignore). Weight goes from 0.0 to 1.0 (`ramp`).
4. Add a test in `src/audit/tests.rs`: one graph that triggers it, one that does not.
5. `just test-parser audit`. The format is in `docs/problem-report-format.md` ("Rules as data").
