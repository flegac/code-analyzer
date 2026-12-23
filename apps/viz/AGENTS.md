# viz (Angular)

- `src/app/core`: the model. No Angular, no services, no UI. Allowed imports between its parts:
  `CORE_MAY_IMPORT` in `src/app/architecture.spec.ts`.
- `src/app/services`: state and scene; never import `ui`.
- `src/app/ui`: standalone components, `OnPush`, signals, selector prefix `cv-`, inline template and styles.
- Data comes from the REST API only (`services/api.service.ts`); the viewer never reads project files.
- Strict TypeScript and templates. Specs are Vitest, beside the file (`x.spec.ts`).
- Use `bun` (`just pm=npm` otherwise).
