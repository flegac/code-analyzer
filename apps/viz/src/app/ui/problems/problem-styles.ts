/** The look of the problems panel: compact rows on a desktop, taller ones to touch on a phone. */
export const PROBLEM_STYLES = `
  :host {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 8px;
  }
  .grow {
    flex: 1 1 200px;
    min-width: 140px;
  }
  .toggle {
    border-width: 2px;
  }
  .toggle.off {
    opacity: 0.4;
  }
  .note {
    padding: 0 8px;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .row {
    display: flex;
    cursor: pointer;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 26px;
    padding: 2px 8px;
    text-align: left;
    background: transparent;
    border: 0;
    border-radius: 0;
    font-size: 12px;
  }
  .row:hover {
    background: rgba(79, 140, 255, 0.16);
  }
  .group {
    font-weight: 600;
    background: rgba(255, 255, 255, 0.04);
  }
  .locate {
    padding: 0 6px;
    background: transparent;
    border: 0;
  }
  .locate.on {
    color: var(--accent);
  }
  .nested {
    padding-left: 28px;
  }
  .more {
    padding-left: 28px;
    color: var(--accent);
  }
  .caret {
    width: 1em;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    padding: 0 6px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.12);
  }
  .chip {
    min-width: 2.6rem;
    padding: 0 0.3rem;
    border-radius: 4px;
    color: #14161c;
    text-align: center;
    font-weight: 600;
  }
  .code {
    font-family: monospace;
  }
  .muted {
    opacity: 0.65;
  }
  @media (pointer: coarse) {
    .row {
      min-height: 40px;
    }
  }
`;
