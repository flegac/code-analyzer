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
  spheres: topic('Show the spheres', 'The translucent spheres around the clusters and their layers. Without them only the nodes and the names remain.'),
  particles: topic('Particles', 'Moving dots along the links. A link goes from the code that uses to what it uses: a call from caller to callee, a read or a write from the operation to the data.'),
  betweenClusters: topic(
    'Between clusters',
    'The big arrows between clusters: all the links from the nodes of one cluster to the nodes of another, added up. The arrowhead shows who uses whom, the thickness how many links. Only the strongest are drawn, and those of a picked cluster.',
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
    'Table of the problems',
    'Every finding of the audit, heaviest first. Filter by level, rule or words; a click goes to the node. The code tells the reading (DOP data oriented, ARC hierarchy, USE usage) and the rule.',
  ),
} as const satisfies Record<string, HelpTopic>;

export type HelpId = keyof typeof HELP;
