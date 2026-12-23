---
name: add-by-example
description: Add a new item of a family the code already has (rule, route, plugin, component, command).
---

1. Find the closest existing item and follow it end to end: definition, registration, test, documentation.
2. Search its name to find every place that lists it (registries, seeds, tables, docs).
3. Copy its shape; add no new abstraction for one item.
4. Test it as its neighbour is tested. Then use `verify`.
