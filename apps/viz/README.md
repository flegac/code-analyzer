# code-viz

3D viewer of the dependency graphs produced by `apps/parser`.
Angular (standalone components, signals, zoneless) on top of `3d-force-graph` / three.js.

```bash
just viz                       # serve http://localhost:4200
just viz-build                 # production build in apps/viz/dist
```

Projects are read from `data/projects/<name>/`, copied to `public/projects` by `scripts/sync-projects.mjs` before each start or build.
Pick one with `?project=<name>`; otherwise `data/projects/config.json` names the default one.
A folder can also be opened from disk with the 📂 button.

Keys (AZERTY): `z q s d a e` rotate the camera, `w x c` align it on an axis, `space` zooms to fit,
`& é " '` toggle the table, filter, settings and config panels.
