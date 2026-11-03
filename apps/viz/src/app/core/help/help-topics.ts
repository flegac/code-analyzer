/** The explanations the ⓘ icons of the interface show: one topic per thing the view displays or lets you set. */
export interface HelpTopic {
  title: string;
  paragraphs: readonly string[];
}

const topic = (title: string, ...paragraphs: string[]): HelpTopic => ({ title, paragraphs });

export const HELP = {
  legend: topic(
    'Legend',
    'What the colours, shapes and sizes of the view stand for. Three lists set the view: Placement (where things stand), Filter (what is shown) and Style (how it looks).',
  ),
  placement: topic(
    'Placement',
    'Where the nodes and the clusters stand in 3D. A placement is a template (a yaml file kept by the server) that sets the clustering and the physics, so the same code can be read through different notions.',
  ),
  filter: topic(
    'Filter',
    'What is shown of the code: which kinds of nodes and links, and how deep. A filter only hides; it never moves anything.',
  ),
  style: topic('Style', 'Colours, shapes, sizes and labels of the nodes, the links and the clusters, like a stylesheet. It changes how the view looks and nothing else.'),
  notions: topic(
    'Notions',
    'A notion is a way of reading the code, with a template for each of the three lists above.',
    'Data oriented: data (fields, variables, constants) and the operations on it are gathered in clusters; data is inside, operations around it. Links are uses: an operation reads or writes data.',
    'Hierarchy: the architecture as it is written: packages, files, classes, and the imports between them.',
    'Usage: who calls, reads, writes or imports whom; code nobody uses stands out.',
  ),
  spacing: topic('Spacing', 'The room kept between clusters. More space reads better but spreads the graph wider.'),
  maxNodes: topic(
    'Max nodes',
    'The most nodes drawn at once. Beyond it the folders, files and classes that hold the detail stay closed, so a big project stays readable and fast. 0 removes the limit.',
  ),
  flatClusters: topic('Clusters in a plane', 'Lays the clusters out on one plane (2D) instead of all around in 3D. Their insides stay in 3D.'),
  boundaries: topic(
    'Cluster boundaries',
    'The translucent bubbles that bound the clusters: coloured for the main clusters, white for the clusters inside them. Without them only the nodes and the names remain.',
    'Click a coloured bubble to follow its cluster. The layers a cluster is made of (data inside, operations around it) are no longer drawn: the legend tells which kinds sit on which layer.',
  ),
  particles: topic('Particles', 'Moving dots along the links. A link goes from the code that uses to what it uses: a call from caller to callee, a read or a write from the operation to the data.'),
  betweenClusters: topic(
    'Arrows between clusters',
    'What they are: a summary of the links between two clusters. Every call, read or write from a node of cluster A to a node of cluster B is counted, and the total becomes one arrow from the centre of A to the centre of B.',
    'How to read them: the arrowhead is at the end that is used (A → B: A uses B); an arrow with two heads means each cluster uses the other. The thickness grows with the number of uses added up. Light blue is the usual colour, orange when both clusters are ticked in the list.',
    'What is left out: an arrow is drawn only when it carries a substantial part of the traffic, that is at least 5 uses and a fifth of everything that goes out of or into one of its two clusters. A few stray links would only saturate the view. The arrows of the picked cluster are always drawn. They are not the links of the graph itself: untick them to see only the links between nodes.',
  ),
  contains: topic('Contains', 'The tree of the code: a folder holds files, a file holds classes, a class holds methods and fields.'),
  problems: topic(
    'Design problems',
    'Colours every node and link by how wrong its design looks, from green (correct) through yellow and orange to red (a problem). The measure is made by the parser, rule by rule, for the reading you picked.',
    'Click Rules… next to the checkbox for the rules and the heaviest findings.',
  ),
  labelLines: topic(
    'Names set out at the edge',
    'A cluster too small on the screen to hold its name would only be hidden by it. Its name is set out around the drawing, on the side where the cluster is, like the labels of a diagram, and a thin white line ending in a dot of the cluster\'s colour joins the two.',
    'These lines are not links of the code. From afar only the names of the biggest clusters are set out; zooming in brings the others, and a name moves over its cluster once the cluster is big enough to hold it.',
  ),
  weight: topic(
    'Weight',
    'The measure of a problem, from 0.0 (correct) to 1.0 (a design problem). Each finding has a weight; a node or a link takes those of its findings put together so that it never passes 1 (two findings of 0.5 make 0.75). A node also takes half the weight of its worst link.',
    'Levels: low below 0.25, medium below 0.5, high below 0.75, critical from 0.75.',
  ),
  problemLinks: topic('Links in error', 'A link that carries a finding is drawn thicker and in the colour of its weight; the heavier it is, the thicker.'),
  problemsTable: topic(
    'Table of the problems',
    'Every finding of the audit, heaviest first. Filter by level, rule or words; a click goes to the node. The code tells the reading (DOP data oriented, ARC hierarchy, USE usage) and the rule.',
  ),
} as const satisfies Record<string, HelpTopic>;

export type HelpId = keyof typeof HELP;
