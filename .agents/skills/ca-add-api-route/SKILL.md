---
name: ca-add-api-route
description: Add or change a REST route or WebSocket message between the server and the viewer.
---

1. Logic in `apps/code-parser/src/server/service/`, types in `model.rs`, outside access behind a trait of `port.rs`
   implemented in `adapter/`.
2. HTTP in `server/api/` only (handler and `routes()`); errors are `{"detail": …}`. Wiring in `server/mod.rs`.
3. Take the services from the space of the caller (`Extension<Arc<Space>>`), check their rights when the route changes
   something or reaches the server's files, and keep the host and origin checks.
4. Test in `server/api/tests.rs`.
5. Client: `apps/viz/src/app/workspace/services/api.service.ts` (or `live.service.ts`).
6. Update the route or message table of `apps/code-parser/README.md`.
