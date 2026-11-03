/** What the panels of the legend and of the configuration have in common: the head, the entries, the glyphs. */
export const PANEL_STYLES = `
header strong {
  flex: 1;
}
.pickers {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.3rem;
  margin-top: 0.35rem;
}
.picker {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  min-width: 0;
}
.picker .head {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.68rem;
  opacity: 0.65;
}
.pickers select {
  min-width: 0;
  width: 100%;
  font-size: 0.74rem;
  text-overflow: ellipsis;
}
header {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.fold {
  padding: 0 0.4rem;
}
h4 {
  margin: 0.5rem 0 0.2rem;
  font-size: 0.72rem;
  font-weight: 600;
  opacity: 0.7;
}
.entry {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  line-height: 1.5;
}
.note {
  opacity: 0.75;
  line-height: 1.4;
}
.glyph {
  display: inline-block;
  width: 0.8rem;
  height: 0.8rem;
  flex: none;
  background: var(--color);
}
.glyph.sphere {
  border-radius: 50%;
}
.glyph.diamond {
  transform: rotate(45deg) scale(0.8);
}
.glyph.triangle {
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}
.glyph.hexagon {
  clip-path: polygon(25% 5%, 75% 5%, 100% 50%, 75% 95%, 25% 95%, 0 50%);
}
.glyph.ring {
  border-radius: 50%;
  background: transparent;
  border: 2px solid var(--color);
  box-sizing: border-box;
}
.glyph.flow {
  width: 1.1rem;
  height: 0.2rem;
  align-self: center;
  background: repeating-linear-gradient(90deg, #c8d0e0 0 0.2rem, transparent 0.2rem 0.4rem);
}
.glyph.big {
  width: 1.1rem;
  height: 0.35rem;
  align-self: center;
  background: var(--color, #8fb0ff);
}
.glyph.line {
  height: 0.2rem;
  width: 1.1rem;
  align-self: center;
}
.group {
  margin: 0.35rem 0 0.1rem;
  opacity: 0.6;
}
.check {
  cursor: pointer;
}
.check input {
  margin: 0;
}
.count {
  margin-left: auto;
  opacity: 0.55;
}
.gradient {
  height: 0.5rem;
  border-radius: 2px;
  margin: 0.2rem 0 0;
}
.scale {
  display: flex;
  justify-content: space-between;
  opacity: 0.75;
}
`;
