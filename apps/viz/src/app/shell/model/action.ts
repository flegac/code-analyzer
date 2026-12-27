/** What an action is done to. */
export type ActionTarget =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'cluster'; readonly id: string }
  | { readonly kind: 'clusters'; readonly ids: readonly string[] }
  | { readonly kind: 'project'; readonly id: string };

export type TargetKind = ActionTarget['kind'];
export type TargetOf<K extends TargetKind> = Extract<ActionTarget, { kind: K }>;

/**
 * Something the user can do to a node, a cluster or a project, whatever the place of the interface it is offered from:
 * every one of them (a panel, a card, a menu, a shortcut) runs the same action, so a fix made here holds everywhere.
 */
export interface Action<K extends TargetKind = TargetKind> {
  readonly id: string;
  readonly kind: K;
  readonly label: string;
  readonly glyph: string;
  readonly hint: string;
  /** Offered in the compact card over the view, not only in the panels. */
  readonly compact: boolean;
  /** Whether it can be done to this target now; true when unset. */
  available?(target: TargetOf<K>): boolean;
  /** For an action that switches something on or off: whether it is on. */
  checked?(target: TargetOf<K>): boolean;
  run(target: TargetOf<K>, value?: boolean): void;
}

export const defineAction = <K extends TargetKind>(action: Action<K>): Action => action as unknown as Action;
