import { DATA_RULES } from './rules-data';
import { HIERARCHY_RULES } from './rules-hierarchy';
import { USAGE_RULES } from './rules-usage';
import type { Notion, NotionId } from './problem';

/** The three readings of the code, each with the problems it is able to see. */
export const NOTIONS: Readonly<Record<NotionId, Notion>> = {
  'data-oriented': {
    id: 'data-oriented',
    label: 'Data oriented',
    summary: 'Data and the operations on it should be gathered. A problem is data without an owner, operations reaching into other clusters, and dead data.',
    rules: DATA_RULES,
  },
  hierarchy: {
    id: 'hierarchy',
    label: 'Hierarchy',
    summary: 'The architecture: folders, files and types should not depend on one another in circles, nor hold or import too much.',
    rules: HIERARCHY_RULES,
  },
  usage: {
    id: 'usage',
    label: 'Usage',
    summary: 'Who uses whom. A problem is a node everything leans on, a node leaning on everything, dead code and calls in circles.',
    rules: USAGE_RULES,
  },
};

export const NOTION_IDS = Object.keys(NOTIONS) as NotionId[];

export const isNotionId = (id: string | null): id is NotionId => id !== null && id in NOTIONS;
