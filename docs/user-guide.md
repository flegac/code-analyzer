# User guide

The viewer, its views, parsing options and the files of a project. Commands: run `just`.

On a big graph in 3D, an element is drawn only once its text can be read, and a sub-cluster only once its name can be written; a cluster with nothing to show yet is a plain sphere, and more appears as you come closer (*Close distant clusters*, in the configuration). Clicking its name frames a cluster with those it exchanges most with (as many as leave it about half of the view); a second click zooms on it alone. Pointing at a cluster, or picking it, fades everything it does not exchange with and leaves only its arrows: orange for what it uses, blue for what uses it. A sub-cluster that is picked (its name, or the arrow keys) shows all it exchanges too, with the clusters beside it and beside those around it, the thicker the more uses between their elements. The cluster looked at is ringed in white, the one that holds it in orange and those it holds in blue, and its elements are all drawn, however small, so that it is seen whole (up to 150 of them). Only that cluster, the one that holds it, those beside it (as plain spheres) and those inside it are then drawn; going back to the whole graph brings the rest back. In 3D, the view is then on the cluster that holds it, which stays as it is, and inside it the one looked at grows to take the middle while those beside it shrink to a ring around it (going from one to another is animated). In a cluster without sub-cluster and at most 40 cards, the cards rest where forces leave them: a pull to the middle, one between those using each other, and a push between all, set by *Node spacing* (configuration, *Advanced*): lower, they are more compact and shown bigger. *Dependency matrix* (configuration) shows the same uses as a table beside the view (in the views whose clusters are the groups of uses, such as *Data oriented*), those that use the others first and cycles in red; with more than a dozen clusters, those that exchange most are first shown as groups (a click opens one); a name opens the card of its cluster (main elements, what it uses, what uses it), a cell shows both ends. Past 300 links, the links of a 3D view are no longer bent round the cards in their way (a data model or a Data Vault laid out flat keeps doing it): the ways would be worked out for one angle of view only, and cost seconds.

The person icon at the top right opens the profile: name, role and what the role allows, and *Sign out* (or *Leave the guest mode*) when the server asks to sign in.

## The viewer

The viewer is laid out like a desktop application. A **menu bar** runs along the top: *File* (open from the
catalogue, parse a code base, open a local folder, analyse again or draw the graph again, close the tab), *View* (show or hide the panels, the
table, the statistics, the clusters panel and the renderer; fit to the screen; reset the render), and three menus to switch
at any time: *Placement*, *Filter* and *Style* list the templates of each axis, one click sets the view to one. Picking a placement also picks the filter and the style of the same name, so that the three lists show the same reading; picking a filter or a style changes that axis alone.
The view has three independent axes: the **placement** (where the nodes and clusters stand in 3D), the **filter**
(which nodes, links and labels are shown) and the **style** (colours, shapes, sizes, labels, links, as with css). Each
axis has its own catalogue of yaml templates, with the same readings of the code (*Architecture*, the folders of the project and what imports what,
*Data oriented*, *Structure 3D* and *Data model*): a project starts with *Architecture*. The clusters side by side are laid out in a plane (2D) at every level. The legend holds the three
lists at its top.
The **menu bar** along the top (File, and View, which opens the panels and the overlays: the toggles keep the menu open) shares its row with the tabs of the open
graphs and a small *Live* / *Static* indicator (the graph follows the code on disk through the server, or not). The
panels open on the left from the menus, each also on a key (`(`, `é`, `"`, `'`, `-`), the table of the nodes on `&`:

1. **Catalogue** (`(`): the graphs listed by the REST server of `code-parser` (`just api`, also started by `just viz`;
   127.0.0.1:4201, local only, see `apps/code-parser/README.md`); the viewer never reads the files itself. Click a
   graph to open it in a tab. **＋ Parse** opens a popup centred on the screen: browse the machine's folders in a file
   explorer, tick the languages, whether to skip tests or build output and to follow `.gitignore`, then **Run**
   (nothing to type; the project is named after the folder). The graph is added to the catalogue and opened (parsing a
   name again replaces its graph). Tabs work like an editor's: click to switch, `×` or middle click to close,
   `PageUp`/`PageDown` to cycle. Each tab keeps its relations, filters, layout and style settings. The graph follows
   the code on disk: the server watches the folder, parses what changed incrementally and pushes the difference, so
   the open graph updates by itself (the tab bar shows `● live`).
   The graphs record the format of the parser that made them: one made by an older parser (before sub-projects, say)
   is parsed again from its folder by the server, in the background as soon as the catalogue is listed and, if you
   open it first, before it is served, so a project is never shown in an outdated format (the catalogue says
   *updating to the new format* meanwhile). The options of the parse are those recorded with the project.
2. **Placement** (`é`): the catalogue of placements. A placement is where the nodes and clusters stand (the
   analysis blocks it relies on, the grouping, the placement settings) kept as a yaml file by the server in
   `data/layouts` (option `--layouts`), like the catalogue of projects. It leaves the filter and the style as they
   are. A **Placement panel** at the bottom left of the view, folded like the legend, always shows the general
   settings: the most nodes drawn (*Max nodes*, 3000 by default, 0 for no limit: the level of detail below), the room left between the clusters (*Spacing*, 3 by default, up to 20, a multiple of the tightest
   arrangement), the centres of the clusters kept in one plane (*2D*, on by default: the clusters stay 3D spheres) and
   the spheres; they are saved with the placement.
   **Design problems.** The *View* panel (that is the one above) also holds *Colour by design problems*, with a *Rules…* button that opens the
   explanation. Every setting, list and legend entry also has a small ⓘ: click it to read what it is. Links in error are drawn thicker, the heavier the more. The measuring is done by the parser, not the viewer: `code_parser::audit` is a rules engine that audits a
   `code-graph/3` and writes a `problem-report/1` (`docs/problem-report-format.md`; command `code-audit`, or `GET
   /api/projects/{name}/problems`). Every rule has a code specific to its lens (`DOP` data oriented, `ARC` structure, `USE`
   usage) and its texts; every node and link gets a weight from 0.0 (correct) to 1.0 (a problem), coloured from green through
   yellow and orange to red, and hovering a node lists its findings. The reading judged is that of the filter, or the one
   picked in the explanation. *View › Table of the problems* lists every finding, heaviest first, cut by level, rule or words;
   a click goes to the node. The colours of the kinds of link are the Okabe-Ito palette, kept far apart in perceived colour (a spec measures it). Click one to set the view to it (or use the *Placement* menu). **Save the current view** stores the view as it is under a name; only
   the settings that differ from the defaults are written. The catalogue is kept small on purpose, with the same readings of the code in the layouts, the styles and the filters. *Architecture*, the view a project opens with: the folders as boxes in layers, one arrow per pair of boxes, cycles in red; a folder opens in place, *Collapse all* goes back to the top level. The tree beside it browses the folders, files, types and their members, or searches them: picking one shows its *usages* (what writes or calls it, what reads it or is called by it), listed under the tree and marked on the boxes, which do not move; the *Interface* button of a folder shows, under the tree, who uses it, what of it is used from outside and what it needs, its neighbours marked on the boxes. *Code*, on a file, a name, a usage or a finding, opens the source at its lines in a tab under the drawing; an import listed for an arrow opens the importing file. *Data model* draws the types as cards, with their methods when *Methods on the cards* is ticked. *Data oriented* (the name refers to data-oriented design and programming) draws the types, variables, constants and functions with no file, folder or import, those used together gathered in clusters named after what they hold, which suggests how the code could be reorganised (what many of the clusters use is set apart as *shared utilities*, whose arrows show only when pointed at or ticked in the configuration); its problems (data written from outside its type, ...) can be highlighted on the drawing and are listed in the report; In *Data oriented* and *Structure 3D* a card shows the name of its element alone, in the colour of its kind, to leave room and keep the text big: the *▸* of a type opens all it lists, over its neighbours, and *▾* closes it. *Structure 3D* holds the same objects and uses as *Data oriented*, placed as they are stored: folders, files and types as nested spheres. In both, the *Structure vs usage* highlight compares the folders with the groups the uses make: green where an element is stored in the folder holding most of its group, red where it is stored elsewhere, in between when its group has no folder of its own; the list under it names what is elsewhere, and a click goes to it. It is a hint of where to look, not a verdict: the groups ignore why code was put where it is; the shipped files carry a revision kept in the folder (`.seeds`): a folder made by an older program takes the new ones, the file it had changed being kept beside as `<id>.yaml.bak`. Loading keeps the filters you set unless the layout
   brings its own.
   The catalogue hides the details: **✎ Edit** opens a popup with the relations, the placement and the yaml of the
   layout (**⚙ Customize** opens the first two alone), and **Save this view in the layout** writes the result in its
   file. In the yaml tab, **Save** writes the text (invalid yaml is refused), **Save and load** also sets the view to
   it, **Delete** removes the file.
   - *Relations tab*: which relations the graph is made of. The two families of links can be switched (**hierarchy**: folders, files, members; **usage**: imports, calls,
     reads, writes, inheritance, types), a view of the parser can be taken as a starting point (`dependencies`,
     `structure`, `usage`, `data-flow`, `calls`, `data-model`), and blocks refine them, applied in order: node kinds,
     edge kinds (and exact links only), detecting communities (Louvain, stored in the `cluster` attribute), merging
     groups (by module, type, kind, file or cluster), and **usage, hubs and problems**: counts who uses what (`fanIn`, `fanOut`,
     `uses`), marks the hubs (used by many) and the problems (loops of uses, classes or modules with too many members,
     code nothing uses) as node attributes, to size nodes by or to filter on. Each block can be switched off, moved and shows the size of the graph it
     outputs. A **Libraries** box decides whether the code outside the project is shown: libraries the code depends on
     (`numpy`, `@angular/core`, `serde`...), and among them the standard library of the languages (`os`, `fs`, `std`).
     They are ignored by default; the box shows how many libraries were found.
   - *Placement tab*: where the nodes go. **↺ Reset render** puts the settings back as when the graph was opened (its
     preset, else the defaults), lays the graph out again from scratch and fits the camera. The positioning algorithm
     (force-directed, trees in 4 directions, radial, layers in depth) and its parameters: for the force layout the
     physics (repulsion, attraction, spherical or planar constraint, strength of the hierarchy against the usage links,
     collapse depth), for the trees the distance between levels. With the **spherical** constraint, nodes sit on
     concentric spheres: choose how many, and for each kind of node (package, class, field, method...) the sphere it is
     kept on, or leave it free to be shared among the spheres by connectivity. **By role** puts the data inside, the
     operations around it and the containers outside. The
     spheres themselves can be drawn (blue inside, orange outside) to see which one each node sits on.
     **A solar system of the hierarchy** (the default, "Spheres for: automatic"): the clusters are nested like planets
     and their satellites. A cluster is a sphere; the nodes that are directly in it sit on spheres of their own at
     its centre, like a sun, and its sub-clusters, each a sphere in turn, are packed tightly around them (their centres
     in one plane when that costs little, on a shell otherwise), and so
     on down the folders, files and classes. Sub-clusters that use one another most, among the relations shown, stand
     side by side; no sphere overlaps another, and each is sized by what is inside it, so that the space is used
     evenly. Big graphs are drawn cheaply: the links of a graph of more than about 800 nodes-and-links are one batch of thin lines instead of a mesh each (thousands of draw calls were what made them slow), and the circles of the sphere guides are batched by colour. Clusters are nested spheres sized by what they hold, so that the depth of the hierarchy does not blow them up: a cluster has its sub-clusters packed at its middle (the related ones side by side, in one plane when that costs little; in the plane the places are then exchanged so that the links between clusters cross each other, and run through a cluster, as little as possible: that comes first, and the direction of the uses only turns or mirrors the whole arrangement towards the reading direction, which changes neither the crossings nor the room), and its own nodes on 1 to 3 concentric layers, at the middle with the sub-clusters around them or around the sub-clusters when that makes a much smaller sphere. Parts with fewer than 10 nodes dissolve into the cluster around them (setting "Fewest nodes in a cluster"). The clusters that are only a number (the communities of the relations) are named after what is inside: the words of the ids of their nodes (folders, files, classes, members, split at capitals and underscores) are counted, the words found in about half of all the nodes (the root package) are never used, and the name is made of the one to three words that are frequent in the cluster and much rarer elsewhere, a word being added only if it brings in nodes the first leaves out. Two clusters never get the same name. Nodes on spheres are placed by the layout alone, without any simulation: each node goes straight to the sphere its kind is bound to (the most used on the inner ones), evenly spread in the order of their ids, so a graph opens at once and always looks the same; nodes cannot be dragged. The simulation is only used when the spherical constraint is off. A graph opens quickly: the nodes start on the spheres the layout will keep them on (spread in the order of their ids, so that the parts of a folder stay together), so the simulation only refines; and a graph of 600 nodes or more is handed to the simulation in three steps, the outer parts of the hierarchy first, so that the clusters are there at once and fill in. Names come in three fixed sizes, so that the level of each is readable at a glance: the clusters looked at (largest), the clusters right inside them (always named), and everything further down (named once big enough on the screen). The outline of every cluster is drawn (fainter and warmer the deeper), "Fewest nodes in a cluster" decides
     which parts are clusters and which dissolve into the one around them, and the level of detail and *Open* in the
     Clusters panel decide how deep the structure goes. The clusters of the level being looked at are named with their
     tick; the clusters inside them are named too, once they are big enough on the screen, so zooming in towards a part
     shows the parts inside it (their names are smaller the deeper they are). **⤢ Fit** brings the picked clusters, or
     everything shown, into view; the camera can back out as far as the scene needs.
     **A sphere for each cluster**: for a code base with no sub-projects, the default "Spheres for: automatic" (or "each cluster") gives every
     cluster (at least "Fewest nodes in a cluster" nodes inside; the 120 biggest) concentric spheres of its own,
     with the layers of the kinds in each (data inside, operations outside in *Cluster spheres*, which also detects the
     communities). The clusters stand on a **global sphere**, spread evenly so that the space is used: they are first
     set apart over it, then those that use one another most, among the relations shown, are brought side by side,
     and overlapping ones pushed apart, the global sphere growing until they fit. What belongs to no cluster that
     counts sits in the middle. The bar over the graph moves from one cluster to the next; the arrow keys walk the tree of the clusters: ↓ goes to the first thing inside (sub-clusters first, the fullest first, then the elements), ↑ back to what holds it (from the top, to the whole graph), ← → round those with the same parent (at the top, those of the same sub-project). The order is the same for the keys, the *Prev* and *Next* buttons and the drawing: the clusters first, the biggest first, then the elements, the most used first; the clusters beside the one looked at go round it clockwise from the top in that order. The view stays on the parent, which fills the screen: only what it holds is drawn, with the arrows between those, and backing away stops there.
     *▦ Flat view*, on the card of the selection, lays what the cluster holds flat: a card per class, function or cluster inside, what uses above what is used (folded side by side when that would be too tall). The bar on top moves around (parent, previous, next, the arrow keys too) and picks the relation shown: all uses, calls, reads, writes, types, extends, implements, or the imports, where the cards are the files. The wheel zooms, a drag moves; a click goes into a cluster, picks an element or opens the code of a file.
     **Sub-projects**: a repository often holds several projects (here a Rust crate and an Angular app). The parser
     recognises them by their manifests (`Cargo.toml`, `package.json`, `pyproject.toml`, `setup.py`, `go.mod`) and
     marks every node with its `project` (parse again to get it). With the spherical constraint each sub-project
     then gets concentric spheres of its own, sized by its nodes, side by side on a ring (what belongs to none
     sits in the middle) and named over their spheres; choose "Spheres for: the whole graph" to put
     everything on the same spheres. The links between two sub-projects (a call, an import) are the ones that cross
     from one set of spheres to the other, drawn like any other link, in the colour of their kind; the *Links between sub-projects* box of the configuration hides them.
     **Tests**: the language plugins say what a test is, and the nodes they mark are drawn in a colour of their own, never the one of the code. They take no room in the layout: they are set afterwards on the outside of the cluster of what they use, and the *Tests* box of the configuration takes them out of the drawing without moving anything else.
     **Clusters** are the parts of the hierarchy (folders, then files, then classes) at the level being looked at: only
     those are named, the graph below them stays visible. The **Clusters panel**, over the left of the graph, lists
     them (colour, name, number of nodes). Click a name to go there, with the camera following it so that the
     keys and the mouse turn around it; the arrow keys walk from there (see above); Space shows the whole graph. The boxes
     **pick** several clusters at once (the tick of a name in the graph, and Ctrl-click on a sphere, do too).
     The list is a tree: ▸ shows the clusters inside one, and every row, at every depth, works the same: the box picks it,
     a click brings it into view, a double-click or ⏎ goes into it. The names in the graph work the same at every level,
     the clusters inside the ones being looked at included: the tick picks, a click brings the cluster into view, a
     second click goes into it. Going into a cluster makes it the whole scene, with its own nested spheres and its own
     names, and the same again for the clusters inside it, down to the files and classes.
     **Open** keeps only what is inside the picked clusters (the one followed when none is picked), drops the
     rest, and lists the clusters inside them; the level of detail then applies to what is left, so each step gives a
     closer look at a part of the application. The path (*All › core › ...*) and **Up** (Backspace) get back out; the
     filter it makes, *Inside the chosen clusters*, is in the Filter panel. Opening needs the clusters to be made
     of the hierarchy (the default); communities and other groupings can be picked and followed but not opened.
     **Clusters as spheres**: tick "Draw the clusters as spheres" and each cluster is drawn as a translucent sphere
     around its nodes; with the spherical constraint a cluster is drawn once per sphere it has nodes on, so a data
     cluster and the operations around it stand apart. The name of each cluster is written at the middle of its
     nodes, always readable at any distance (the 60 biggest; tick it off to hide them), in a box of the colour of the
     cluster with a tick when it is picked; where names would overlap on the screen they are parted a little, the
     biggest clusters keeping their place. A group with only a few nodes inside it (4 by default, "Fewest nodes in a
     cluster") is a mere folder, not a cluster: it gets neither sphere nor name. Clusters are linked by **one link per
     pair**, drawn between their names, as thick as the links it sums up are many, with an arrow at the end of each
     way it is used (both, for a cycle); the links between the nodes of two different clusters are not drawn on their
     own. Pick clusters and the precise links between the nodes of every pair of picked clusters appear, their link
     turning orange. The same arrows join the sub-clusters inside a cluster, at every level of the hierarchy: they appear once the cluster around them is big enough on the screen (zoom in), and more levels exist when the most nodes shown is raised; each cluster has its own thickness range, and only the substantial arrows are drawn (see *Arrow threshold*). Sub-projects are named in larger boxes over their spheres.
3. **Filter** (`"`): which nodes and links to keep among those of the active relations: select by name (`a.b.*`,
   `*.c`, `@group`), minimum degree, minimum link weight, neighbourhood of a node, collapse by
   depth. Nodes can still be unticked by hand ("Pick nodes by hand"). Loading a layout keeps the filters you set.
   **Level of detail** keeps a graph of any size workable: *Overview* (about 200 nodes and the 6 strongest links of
   each), *Balanced* (3000, the default), *Detailed* (5000, the weakest links dropped) or *Everything* (also in the
   *View* menu). The graph is cut like a tree: the top level first, then the folders are opened level by level,
   the biggest first, as long as the nodes fit; what stays closed stands for everything below it (it is drawn as
   one node, with the number of `members` as an attribute to size it by). A graph that fits is shown whole, and
   one with hundreds of thousands of nodes is cut in about a second. The *strongest links* filter keeps, for
   each node, only its N most used links. For the drawing itself a big graph is made lighter: past a few
   thousand nodes and links only the nodes that deserve a label get one, the cluster force and the moving dots
   on the links are switched off, and the simulation stops earlier.
3b. **Filters** (at the top of the *Filter* panel, `"`): the catalogue of filters, kept in `data/filters` (option
   `--filters`). A filter names the kinds of node and of link kept, whether the links of the hierarchy and the labels
   (of the nodes, of the clusters) are shown, and may add filter blocks; it leaves the placement and the style as they
   are. Picking kinds by hand in the legend leaves the template.
4. **Style** (`'`): the catalogue of styles. A style is a look of the graph (colours, shapes, sizes,
   labels, links) kept as a yaml file by the server in `data/styles` (option `--styles`), like the
   layouts. Click one to set the look to it (or use the *Style* menu). *Save the current look* stores it under a name. The folder starts with
   the same readings: *Architecture* (the folders as boxes in layers, one arrow per pair of boxes, cycles in red; a click opens a folder, or lists the imports of an arrow).
   **✎ Edit** opens a popup with the precise settings (**Settings** tab) and the yaml of the profile (**YAML** tab); **⚙ Customize** opens the settings alone.
   - *Types*: colour, shape (sphere, square, diamond, triangle, hexagon, ring) and size of each kind of object
     (package, module, class, interface, enum, field, variable, constant, function, method). Tick or untick
     "tell methods from functions", "fields from variables and constants", "classes, interfaces and enums apart"
     to draw them alike: with data and transformations merged, the view shows the clusters of **data** and the
     **transformations** around them. Nodes can also take the colour of their cluster instead of their type.
   - *Nodes and labels*: size by a metric or a number (uses, users...), colour by any attribute or metric (numbers
     from green to red, texts one colour per value), texts, and where nodes crowd, only the labels that fit are drawn
     (containers and well-connected nodes first, the selected node always) while each crowded area gets one label
     naming it. "Hide overlaps", "Area labels" and the spacing can be changed; zooming in brings the hidden labels back.
   - *Links*: colour of the hierarchy and of the usage, width (optionally by number of uses), opacity, particles, metrics.
5. **Code** (`-`): click a node of the graph (a file, a class, a function...) to read its code in its whole file, with the
   lines of the node put forward and scrolled into view (CodeMirror: highlighting, line numbers of the file). It is read
   only: the code is never written back. The text comes from the server, and follows the file on disk.
6. **Configuration** and **Legend**, together in one panel at the right of the graph. The configuration is what to study and show: the
   three lists (placement, filter, style: the readings above), a checkbox for each kind
   of node and of link (with the number that can be drawn; a link kind that joins hidden kinds of node shows its nodes when
   ticked), the particles, the summary arrows between clusters (the main lines between clusters, on by default) and the links between clusters drawn one by one (off by default)
   (thickness between the weakest and the strongest drawn, *Arrow threshold* to keep only the strongest), and the settings
   of the view (spacing, most nodes, 2D, colouring by design problems, cluster boundaries) are in their own small *View* panel at the bottom left. The legend says what the result
   stands for: the place of each cluster in the flow of uses (sources in blue, sinks in amber, the central and the external apart) or the gradient of a metric, sizes, links, layers and boundaries. Links are
   directed, from the code that uses to what it uses (a call: caller to callee; a read or a write: operation to data),
   and the particles run that way. Both fold away with their arrow.
   Hovering a node gives a short card (name, kind, where it is, how it is used, its worst design problem); selecting it
   opens a **details** panel at the top left with everything known of it, and its design problems: click one to go to the
   node or to the link it is about. The status bar's problem figures open the **table of the problems**, which lists
   them heaviest first and goes to the node or link of a row when clicked.
   The **status bar** along the bottom gives the figures at a glance (nodes and links shown, clusters, design problems found,
   frames per second, and *Live* / *Static*: whether the graph follows the code on disk through the server); *View ›
   Statistics…* (or a click on the figures) opens them in full: by kind, the problems, draw calls.
   The **Operations** menu holds the functions that produce something from the project. *Problems report…* asks the parser
   server (`GET /api/projects/{name}/report`) for the findings of the three lenses as data (a `problem-digest/1`: the rules that
   found something, the heaviest findings of each, and for each node concerned its place in the code and how many nodes use it
   and how many it uses); the viewer does the rest: it ranks the nodes, the links and the files, lays the report out as markdown
   and draws it as a document in a popup. *Regenerate* asks the server again, *Filter* narrows the report (severity at least,
   lenses, rules, a word to look for, how many rows) and the document follows at once, *Preview* and *Markdown* switch between the
   drawn document and its source, and *Copy* (or *Download*) gives the filtered report as markdown, with its size in tokens: made to
   be pasted into a prompt asking an agent to fix the design.
7. **Table** (`&`, the table icon): the nodes as raw data, docked under the graph (drag its top edge to resize it),
   for what a drawing does not tell. One row per node the pipeline keeps, one column per attribute (kind, file,
   `fanIn`, `uses`, problems...), sortable, and the columns can be hidden. The search takes terms separated by
   spaces, all of which must match: a word (in the id or any text column), `kind:func` (contains), `kind=class`,
   `kind!=class`, `fanIn>5` (also `>=`, `<`, `<=`), `-test` to negate, `"two words"`, `/regex/i` on the id.
   Click picks a row, Ctrl-click adds or removes it, Shift-click extends, the header checkbox picks all the rows
   shown; double-click shows the node in the graph. A picked set can be **highlighted** (the other nodes fade in the
   graph), **fitted** by the camera, kept alone or dropped (**Keep only** / **Drop** add an editable filter, *Chosen
   nodes*, to the filter panel), copied as ids or downloaded as csv. The graphs give an intuition and show where
   to look; the table is for working through what they found.

Changing a setting redraws only what it affects: link styles, colours, sizes, the node meshes (text, visibility)
or the simulation, once per batch of changes. Links are coloured by kind. A new graph starts with the filters of its
first view and the *Balanced* level of detail.

## More precise resolution with SCIP

```bash
rust-analyzer scip .                      # or: scip-typescript index, scip-python index
just parse . --scip index.scip
```

## Project format

A project lives in `data/projects/<name>/`:

- `graph.json`: the graph, see [docs/graph-format.md](graph-format.md) (generated, not committed)
- `config.json`: optional, `preset`, `filter` (and `graph` to display another file than `graph.json`)
- `presets/<name>.preset.json`: optional physics and visual settings

`filter` selects and excludes nodes before display:

```json
{
  "filter": {
    "selected": ["@core", "my.pkg.*"],
    "excluded": ["@stdlib"],
    "groups": { "stdlib": ["typing", "dataclasses"], "core": [] }
  }
}
```

Each entry is an exact id (`a.b.c`), a prefix (`a.b.*`), a suffix (`*.b.c`) or a reference to a group (`@name`).
`selected` defaults to everything when empty and `excluded` wins over `selected`.
