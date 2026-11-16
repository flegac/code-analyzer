/** What the server lists of a yaml catalogue (layouts, styles). */
export interface CatalogSummary {
  id: string;
  name: string;
  description?: string;
  /** The kind of project it is made for (`data-model`); absent for code. */
  domain?: string;
}
