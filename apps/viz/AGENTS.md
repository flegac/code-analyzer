# viz (Angular)

- `src/app/<domain>/{model,operations,services,ui}` (the map is in `docs/architecture.md`): a file goes to the domain
  of its responsibility, then to its layer. One responsibility per file, but do not split one over several.
- `model` and `operations`: no Angular, no services, no UI. Allowed imports between domains: `PURE_MAY_IMPORT` in
  `src/app/architecture.spec.ts`. It also refuses cycles between files, type imports included.
- `services`: state and orchestration; never import `ui`.
- `ui`: standalone components, `OnPush`, signals, selector prefix `cv-`, inline template and styles.
- Data comes from the REST API only (`workspace/services/api.service.ts`); the viewer never reads project files.
- Strict TypeScript and templates. Specs are Vitest, beside the file (`x.spec.ts`).
- Use `bun` (`just pm=npm` otherwise).
- Specs build their graphs and placed nodes with `src/testing/fixtures.ts`: extend it rather than copy a builder.
  Use `it.each` only when knowing which case failed matters; else one test naming the offenders.
