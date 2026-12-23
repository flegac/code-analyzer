---
name: verify
description: Check a change with the cheapest sufficient tests and report the result. Use before saying work is done.
---

Commands and known failures are in `.agents/project.md`.

1. While editing, run the narrowest test.
2. At the end, run the lint and tests of the parts touched; everything if a shared contract changed.
3. Long output: redirect to a file, then search it for failures.
4. Compare with the known failures. Fix what your change caused, report the rest.
5. A check that did not run, or a behaviour not tried, is said as such.
