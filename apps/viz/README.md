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
project of its own kind (`meta.domain: database`). Such a project is offered the views made for it only (the
`domain: database` layouts, filters and styles, *Data model* by default). The *Data model* view is also available for
code projects, where it shows the data types and the links between them, each language in its own box; its own presets are `data-model-code`. The
blocks of the data model live in `src/app/core/pipeline/datamodel` (`table-cards`: every table a card listing its
columns, keys first, and which of them leads to which table; `table-groups`: the tables the keys bind tightly in one
cluster per schema, named after the most referenced). The `tables` placement (`src/app/core/layout/place-tables.ts`,
with dagre) puts each group in a sphere (a table alone in its group is in none), the spheres apart in a plane, a table left of the tables it refers to (a reference leaves its card by the side); a reference is drawn from the
row of its key to the table it leads to, blue when the database declares it, orange when it is read from the names of
the columns. The *Data Vault* placement reads the model as a Data Vault: `data-vault` tells the hubs, links and
satellites apart by the prefixes of their names (cards blue, red, yellow, the other tables grey) and makes a cluster of
each hub and each link with its satellites; the `vault` placement (`src/app/core/layout/place-vault.ts`) sets each hub or
link amid the rings of its satellites and the circles of the clusters apart, without overlapping, each near those it
refers to, the clusters drawn as spheres. In both, `untangle` (`src/app/core/layout/untangle.ts`) then moves, swaps,
mirrors (and, in a Data Vault, turns) the spheres for the references to cross the fewest cards and one another, none
leaving its card above or under the table it leads to, the links to another layer leaving the way clear on its side. `data-vault` also tells the layer of the architecture each table stands in
(landing, staging, raw vault, business vault, information mart, reference, other), by the name of its schema, else the
prefix of its name (`pit_`, `dim_`…), else the raw vault for a hub, a link or a satellite; each layer is a box, the
boxes in a row in the order the data flows, and a cluster stays in one layer. The references of a data model are cubic
Béziers (`linkCurve` in `src/app/core/render/link-span.ts`) as straight as they can be, leaving the row of their key
turned only a little across the side of its card, and coming in aiming at the middle of the card they reach, stopped
at its border; between plain nodes they stay straight. `routeBends`
(`link-routing.ts`) bends a link aside only to go round a card in its way, by the least amount that clears it, and sets
apart the links joining the same two tables; it routes again when the cards move or the view turns, the links easing
to their new bend. The Configuration panel of a data model sets the tables shown, the two kinds of references, the groups and
the room between tables, and the curves (their tension, the turn at the cards, the most a link bends aside, the room
kept around the cards, and S-bends: a second control point, for a link no arc clears). Where the nodes of a project stood when it was last shown is kept too: opening it again
draws them there at once, a simulated layout then only takes a few steps. A placement is kept in the
browser (IndexedDB, the 40 last used): the same graph with the same settings is drawn at once the next time. A
placement of clusters of tables is then taken on and untangled further in the background, a few rounds while it still
improves (`seedDiscs` in `src/app/core/layout/seed-discs.ts` takes back the clusters that are still the same, turned
or mirrored), and one worked out after the settings changed starts from the last one of the project. The *Highlight* of a data model offers the problems of its design as a Data Vault, which the server audits (the `data-vault`
lens of `code-parser`, rules `DV001`…): satellites of several parents or none, links of fewer than two hubs or on links,
hubs with references, satellites without history, layers against the flow. The user and the password are sent once: the viewer shows and remembers the address without them, and the server keeps them in the keyring of its operating system, so that reloading the model needs no login. Only when the stored login is missing or refused does the dialog open again.

Keys (AZERTY): `z q s d a e` rotate the camera, `w x c` align it on an axis, `space` zooms to fit,
`& é " '` toggle the table, filter, settings and config panels.
