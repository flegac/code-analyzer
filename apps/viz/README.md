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

File › *Read the data model of a database…* (or the *Database* tab of *Open a project*) gives the server the address of
a PostgreSQL, MySQL/MariaDB or SQLite database, and a password apart: its tables, views, columns and foreign keys become a
project of its own kind (`meta.domain: data-model`). Such a project is offered the views made for it only (the
`domain: data-model` layouts, filters and styles, *Data model* by default), and the code views are kept for code: the
blocks of the data model live in `src/app/core/pipeline/datamodel` (`table-cards`: every table a card listing its
columns, keys first, and which of them leads to which table; `table-groups`: the tables the keys bind tightly in one
cluster per schema, named after the most referenced). The `tables` placement (`src/app/core/layout/place-tables.ts`,
with dagre) puts each group in a box, in a plane, a table above the tables it refers to; a reference is drawn from the
row of its key to the table it leads to, blue when the database declares it, orange when it is read from the names of
the columns. The *Data Vault* placement reads the model as a Data Vault: `data-vault` tells the hubs, links and
satellites apart by the prefixes of their names (cards blue, red, yellow, the other tables grey) and makes a cluster of
each hub and each link with its satellites; the `vault` placement (`src/app/core/layout/place-vault.ts`) sets each hub or
link amid the rings of its satellites and the circles of the clusters apart, without overlapping, each near those it
refers to, the clusters drawn as spheres. The Configuration panel of a data model sets the tables shown, the two kinds of references, the groups and
the room between tables. The password is neither kept by the server nor by the viewer: reading the model again asks for
it.

Keys (AZERTY): `z q s d a e` rotate the camera, `w x c` align it on an axis, `space` zooms to fit,
`& é " '` toggle the table, filter, settings and config panels.
