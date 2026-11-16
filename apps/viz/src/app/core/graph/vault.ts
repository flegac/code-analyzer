/** What a table is in a Data Vault: a hub (business keys), a link (between hubs), a satellite (the history of a hub or a link), or none of them. */
export type VaultKind = 'hub' | 'link' | 'satellite' | 'other';

/** The attribute telling what a table is in the Data Vault. */
export const VAULT_ATTRIBUTE = 'vault';
