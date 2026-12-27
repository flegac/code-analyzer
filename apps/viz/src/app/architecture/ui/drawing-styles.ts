/** The look shared by the drawings made of columns. */
export const DRAWING_STYLES = `
  :host { position: absolute; inset: 0; z-index: 3; display: flex; flex-direction: column; background: #07070f; color: #e8ebf4; font-size: 0.82rem; color-scheme: dark; scrollbar-width: thin; scrollbar-color: #2c3a66 transparent; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; padding: 0.6rem 0.9rem; }
  .bar select, .bar input { min-width: 18rem; }
  .columns { flex: 1; display: flex; gap: 1rem; min-height: 0; overflow-x: auto; padding: 0 0.9rem 0.9rem; }
  .column { flex: 1 1 0; min-width: 17rem; overflow-y: auto; }
  h4 { margin: 0 0 0.5rem; color: #8a94a6; }
  h5 { margin: 0.6rem 0 0.25rem; color: #8a94a6; font-weight: 400; overflow-wrap: anywhere; }
  .item { display: flex; align-items: baseline; gap: 0.5rem; width: 100%; margin-bottom: 0.25rem; padding: 0.3rem 0.55rem; text-align: left; font: inherit; color: inherit; background: #1b2440; border: 1px solid #2c3a66; border-radius: 6px; cursor: pointer; overflow-wrap: anywhere; }
  .item.on { border-color: #f4d03f; }
  .item.faded { opacity: 0.3; }
  .kind, .note { flex: none; color: #8a94a6; font-size: 0.72rem; }
  .note { margin-left: auto; }
  .row { display: flex; gap: 0.25rem; }
  .row .go { flex: none; width: auto; }
`;
