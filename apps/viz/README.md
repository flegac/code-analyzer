# code-viz

3D viewer of the graphs produced by `apps/code-parser`.
Angular (standalone components, signals, zoneless) on top of `3d-force-graph` / three.js.

```bash
just viz                       # serve http://localhost:4200, with the REST server (http://127.0.0.1:4201)
just viz-front                 # the viewer alone: Settings › Server connection joins a server, now or later
just build                     # production build in apps/viz/dist
```

The viewer reads the catalogue, graphs and configs only through the REST API of `apps/code-parser`
(`/api` is proxied to it). Open one with `?project=<name>`; otherwise the most recent project is shown.
A folder can also be opened from disk with the 📂 button.

Keys (AZERTY): `z q s d a e` rotate the camera, `w x c` align it on an axis, `space` zooms to fit,
`& é " '` toggle the table, filter, settings and config panels.
