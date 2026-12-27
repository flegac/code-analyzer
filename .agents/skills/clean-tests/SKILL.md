---
name: clean-tests
description: Shrink and tidy a test suite without losing what it protects. Use when asked to clean tests, when they are slow or flaky, or after a long piece of work that added many.
---

A test is kept for the behaviour it protects, not for the code it touches.

1. Measure first: number of tests, test lines against code lines, run time, the slowest and the flaky ones. Keep the
   figures to compare at the end.
2. Pick one area. For each test, ask what defect would make it fail, and that no other test would catch.
3. Remove those that:
   - check what another test already checks, at this level or a higher one;
   - restate the code (constants, wiring, a mock returning what it was told to);
   - follow private structure, so that they break on a refactor that changes no behaviour;
   - were scaffolding to find a bug or try a design.
4. Rewrite rather than remove:
   - cases differing only by their data: one table-driven test;
   - the same builders and fixtures in several files: one shared helper;
   - wall-clock limits and unseeded randomness: count the work done, or move the measure to a benchmark;
   - a slow test: the smallest input that still shows the behaviour.
5. Keep: the regression test of a real bug, edge cases, architecture and contract tests.
6. Change no production code in the same pass, and do not weaken an assertion to make a test pass.
7. Prove nothing was lost: break the behaviour a removed test covered and see another one fail; compare coverage if
   the project measures it.
8. Report the figures before and after, and what was removed and why. A large removal is proposed before it is done.
