import { VAULT_COLORS } from './attribute-colors';

export interface CardRole {
  color: string;
  meaning: string;
  /** Drawn with an outline of its own colour, to be seen among the cards of the clusters. */
  outlined?: boolean;
}

/** What a card is, told apart at a glance by its colour: the header, a tint of the body and, for the interfaces, the outline. */
export const CARD_ROLES: Readonly<Record<string, CardRole>> = {
  data: { color: '#2ecc71', meaning: 'Data of a cluster' },
  service: { color: '#f39c12', meaning: 'Operations of a cluster' },
  api: { color: '#4f8cff', meaning: 'API: what the other clusters use', outlined: true },
  interface: { color: '#c678ff', meaning: 'Interface: what some clusters use of another', outlined: true },
  internal: { color: '#7f8c9a', meaning: 'What stays inside a cluster' },
  part: { color: '#2ecc71', meaning: 'Fields of a type used together' },
  unused: { color: '#ff6b6b', meaning: 'Used by nobody' },
  // the vault is also a role of a card: its header, a tint of its body and its border carry the same colour
  hub: { color: VAULT_COLORS.hub, meaning: 'Hub: the business keys', outlined: true },
  link: { color: VAULT_COLORS.link, meaning: 'Link: between hubs', outlined: true },
  pit: { color: VAULT_COLORS.pit, meaning: 'Point-in-time table: a snapshot of satellites' },
  bridge: { color: VAULT_COLORS.bridge, meaning: 'Bridge table: a many-to-many of satellites' },
  satellite: { color: VAULT_COLORS.satellite, meaning: 'Satellite: the history of a hub or a link' },
};

/** The colour of a card's role, when the role has one. */
export const roleColor = (stereotype: string | null | undefined): string | undefined => (stereotype ? CARD_ROLES[stereotype]?.color : undefined);
