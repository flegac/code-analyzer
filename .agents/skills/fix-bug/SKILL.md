---
name: fix-bug
description: Fix wrong behaviour, a crash or a failing test.
---

1. Reproduce it: a failing test if possible, else the exact command and its output.
2. Find the cause before changing code; say it in one sentence.
3. Fix the cause, not the symptom. Look for the same mistake nearby.
4. The test fails without the fix and passes with it. Then use `verify`.
