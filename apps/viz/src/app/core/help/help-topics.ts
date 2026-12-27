/** The explanations the ⓘ icons of the interface show: one topic per thing the view displays or lets you set. */
export interface HelpTopic {
  title: string;
  paragraphs: readonly string[];
}

const topic = (title: string, ...paragraphs: string[]): HelpTopic => ({ title, paragraphs });

export const HELP = {
  legend: topic('Legend', 'What the colours, shapes, sizes and links of the view stand for, as the view is now. What to show is chosen in the configuration.'),
  config: topic(
    'Configuration',
    'What to study and what to show. Three lists set the view: Placement (where things stand), Filter (what is shown) and Style (how it looks). Under them, the kinds of node and of link to show, and how the links between clusters are drawn.',
  ),
  placement: topic(
    'Placement',
    'Where the nodes and the clusters stand in 3D. A placement is a template (a yaml file kept by the server) that sets the clustering and the physics, so the same code can be read through different lenses.',
  ),
  filter: topic(
    'Filter',
    'What is shown of the code: which kinds of nodes and links, and how deep. A filter only hides; it never moves anything.',
  ),
  style: topic('Style', 'Colours, shapes, sizes and labels of the nodes, the links and the clusters, like a stylesheet. It changes how the view looks and nothing else.'),
  lenses: topic(
    'Lenses',
    'A lens is a way of reading the code, with a template for each of the three lists above.',
    'Architecture: the folders as boxes in a plane, what imports above what it imports, one arrow per pair of boxes, cycles in red. A click opens a folder; the tree beside it shows the usages of a type, a field or a function on the drawing. It is the view a project opens with.',
    'Interfaces: what a folder offers to the rest of the code, who uses it and what it needs.',
    'Data model: the types of the code as cards listing their fields, and their methods when asked.',
    'Data oriented: types, data and operations with no file or folder, those used together gathered in clusters, as a way to reorganise the code.',
  ),
  closeDistant: topic(
    'Close distant clusters',
    'On big graphs in 3D, an element is drawn only once its text can be read, and a sub-cluster only once its name can be written; a cluster with nothing to show yet is a plain sphere of its colour. Come closer (mouse wheel, or a click on a name) to see more. The arrows between clusters stay.',
  ),
  spacing: topic('Spacing', 'The room kept between clusters. More space reads better but spreads the graph wider.'),
  nodeSpacing: topic('Node spacing', 'The room kept around the nodes inside a cluster. More space shows the relations better but makes the clusters bigger. In the cluster looked at, it is the repulsion between the cards: lower it to show them bigger.'),
  maxNodes: topic(
    'Max nodes',
    'The most nodes drawn at once. Beyond it the folders, files and classes that hold the detail stay closed, so a big project stays readable and fast. 0 removes the limit.',
  ),
  languageSilos: topic('Languages in silos', 'Each language gets a big box of its own, side by side, holding the project blocks written in it. Only the file system links languages, so the views that ignore it keep them separate.'),
  projectBlocks: topic('Sub-projects as blocks', 'When the code base has several sub-projects (a crate, a web app...), each is laid out on its own in a framed block, and the blocks stand in layers worked out from what uses what: the projects nobody uses on top, what they rely on below.'),
  splitLanguages: topic('One block per language', 'A sub-project written in several languages (a server in Python with its SQL, a shader library...) is shown as one block per language. Nothing is inferred between languages: the links between the blocks are only those the parser found.'),
  flatClusters: topic('Clusters in a plane', 'Lays the clusters out on one plane (2D) instead of all around in 3D. Their insides stay in 3D.'),
  boundaries: topic(
    'Cluster boundaries',
    'The translucent bubbles that bound the clusters: coloured for the main clusters, white for the clusters inside them. Without them only the nodes and the names remain.',
    'Click a coloured bubble to follow its cluster. The layers a cluster is made of (data inside, operations around it) are no longer drawn: the legend tells which kinds sit on which layer.',
  ),
  interCluster: topic(
    'Links between clusters',
    'The links from a node of one cluster to a node of another, drawn one by one. Each one keeps its colour: the kind of link.',
    'Untick it to see only the links inside the clusters, and the summary arrows if they are ticked.',
  ),
  arrowThreshold: topic(
    'Arrow threshold',
    'The share of the exchanges of a cluster (what goes out of it and into it, towards other clusters) that an arrow must carry to be drawn, with at least 5 uses. Higher: only the strongest arrows. The arrows of a picked cluster are always drawn.',
  ),
  betweenClusters: topic(
    'Arrows between clusters',
    'What they are: a summary of the links between two clusters. Every call, read or write from a node of cluster A to a node of cluster B is counted, and the total becomes one arrow from the centre of A to the centre of B.',
    'How to read them: the arrowhead is at the end that is used (A → B: A uses B); an arrow with two heads means each cluster uses the other. The thickness grows with the number of uses added up, between the weakest arrow drawn (thin) and the strongest (thick); the legend gives both numbers. Light blue is the usual colour, orange when both clusters are ticked in the list.',
    'At every level: inside a cluster that is big enough on the screen, the same arrows join its sub-clusters, one level after the other, so that zooming in (or raising the most nodes shown, which opens more levels) shows how the parts of a part use one another. Each cluster has its own thickness range.',
    'At every level: inside a cluster that is big enough on the screen, the same arrows join its sub-clusters, one level after the other, so that zooming in (or raising the most nodes shown, which opens more levels) shows how the parts of a part use one another. Each cluster has its own thickness range.',
    'Looking at one cluster: pointing at its name or sphere, or picking it, leaves only its arrows (the weak ones too, up to 24): orange for what it uses, blue for what uses it. The rest fades.',
    'What is left out: an arrow is drawn only when it carries a substantial part of the traffic, that is at least 5 uses and a fifth of everything that goes out of or into one of its two clusters. A few stray links would only saturate the view. The arrows of the picked cluster are always drawn. They are not the links of the graph itself: untick them to see only the links between nodes.',
  ),
  contains: topic('Contains', 'The tree of the code: a folder holds files, a file holds classes, a class holds methods and fields.'),
  problems: topic(
    'Design problems',
    'Colours every node and link by how wrong its design looks, from green (correct) through yellow and orange to red (a problem). The measure is made by the parser, rule by rule, for the reading you picked.',
    'Click Rules… next to the checkbox for the rules and the heaviest findings.',
  ),
  weight: topic(
    'Weight',
    'The measure of a problem, from 0.0 (correct) to 1.0 (a design problem). Each finding has a weight; a node or a link takes those of its findings put together so that it never passes 1 (two findings of 0.5 make 0.75). A node also takes half the weight of its worst link.',
    'Levels: low below 0.25, medium below 0.5, high below 0.75, critical from 0.75.',
  ),
  problemLinks: topic('Links in error', 'A link that carries a finding is drawn thicker and in the colour of its weight; the heavier it is, the thicker.'),
  problemsTable: topic(
    'Problems',
    'Every finding of the audit, heaviest first, grouped by rule or by file as in the problems view of an IDE. Filter by level, nodes or links, and words; a click goes to the node. The code tells the reading (DOP data oriented, ARC structure, USE usage, DEAD dead code, DV Data Vault) and the rule.',
  ),
  tableSpacing: topic('Room between tables', 'The room kept between two tables of a group, one above the other and from one layer to the next. A table stands left of the tables it refers to.'),
  grid: topic(
    'Grid',
    'The step of the grid, in node radii. Kept as a setting for the layouts that use one; the Data Vault view groups the linked tables into components and gives each its own band across the layers instead of following a grid.',
  ),
  linkCurves: topic(
    'Shape of the references',
    'A reference runs from the row of its key to the table it refers to. Straight, it crosses from one card to the other without following the axes of the screen; right-angled, it follows the horizontal and vertical lines; curved, it bends aside around the cards in its way. These settings shape the drawing only, not where the tables stand.',
  ),
  curveShape: topic(
    'Arrows',
    'Straight draws each reference as one line from card to card, without following the horizontal and vertical lines of the screen. Right angles routes it along those lines; Curves bends it around the cards in its way.',
  ),
  curveOrthogonal: topic(
    'Right angles',
    'Links leave and reach the cards straight across their sides, then run along the horizontal and vertical lines of the screen, as on a plan: a link between two cards at nearly the same height meets the second one with a short step rather than a long arc. A link goes round the cards in its way and crosses as few other links as the lines allow.',
  ),
  curveTension: topic('Tension', 'How far the curve keeps the way it leaves and reaches a card with: low, nearly straight lines; high, wide curves.'),
  curvePull: topic('Turn at the cards', 'How much a link turns to leave or reach a card straight across its side rather than heading at once to the other end.'),
  curveDetour: topic('Detour', 'The most a link bends aside to go round the cards in its way, as a share of its length; 0 never bends it, the links run over the cards.'),
  curveBundle: topic(
    'Merge links to one table',
    'In every view, the links that reach the same table, or the same node, meet as soon as their ways come this near (in node radii), and run on as one line: a tree instead of a sheaf, each piece drawn once. 0: they never meet. Between the boxes of a view (the schemas of a data model, the layers of a Data Vault), the links of a box to the same table always meet just out of their box, then come into the other box by its side facing them.',
  ),
  curveClearance: topic('Room around the cards', 'The room a link going round a card keeps from it, in node radii: more room, longer detours.'),
  curveTwists: topic(
    'S-bends',
    'A link that no arc clears may also bend in an S: its two handles moved aside each its own way, a second control point of its shape. Slower to work out on a big model.',
  ),
  tableGroups: topic(
    'Groups of tables',
    'The tables the keys bind tightly make a group, drawn in a sphere of its own and named after its most referenced table; a table alone in its group is in none. A higher resolution makes more, smaller groups.',
  ),
  schemasApart: topic('Schemas apart', 'Each schema has groups of its own: a table is never grouped with a table of another schema, though the references between them stay drawn.'),
  columnTypes: topic('Column types', 'Each column of a card shows its type after its name, by its usual short name (varchar, timestamptz, int…) as the database lists it, and "null" when it may be empty. PK marks a primary key, FK a foreign key (fk when read from the column names). The cards keep their size either way.'),
  declaredKeys: topic('Declared foreign keys', 'The foreign key constraints the database holds. Each one is drawn from the row of its column to the table it refers to.'),
  inferredKeys: topic(
    'References read from the names',
    'References the database does not declare, read from the names of the columns: a column named like the key of another table (customer_id and customers.id, hub_customer_hk and hub_customer.hub_customer_hk), of the same type. dbt models and Data Vaults hold no constraint at all; these keys are marked fk, in lower case, on the cards.',
  ),
  linkWidth: topic('Link width', 'The width of the references on the screen, in pixels: it stays the same however far the view is.'),
  vaultClusters: topic(
    'Compact vault clusters',
    'Shows every hub, link, point-in-time or bridge table as one card holding its own fields and those of its satellites, each prefixed by the name of the satellite. The key back to the hub and the load timestamp are left out. Untick to draw the clusters again, one card per table; the +/− buttons on the view still change one cluster at a time.',
  ),
} as const satisfies Record<string, HelpTopic>;

export type HelpId = keyof typeof HELP;
