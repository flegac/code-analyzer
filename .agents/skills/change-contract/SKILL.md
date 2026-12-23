---
name: change-contract
description: Change an API, a data format or a schema that several parts or stored data rely on.
---

1. List the producers, consumers, stored data and documentation of the contract before editing.
2. Decide what happens to old data and old clients (version number, migration, default); ask if it loses data.
3. Change definition, producers, consumers and documentation together.
4. Run the tests of every side. Then use `verify`.
