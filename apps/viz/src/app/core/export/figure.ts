/** The view as flat shapes in pixels, back to front: what a vector picture is drawn from. */
export interface Figure {
  width: number;
  height: number;
  background: string;
  title: string;
  clusters: readonly FigureCluster[];
  links: readonly FigureLink[];
  nodes: readonly FigureNode[];
}

export interface FigureCluster {
  x: number;
  y: number;
  radius: number;
  color: string;
  name?: string;
}

export interface FigureLink {
  from: Point2;
  to: Point2;
  color: string;
  width: number;
  opacity: number;
  arrow: boolean;
}

export interface FigureNode {
  x: number;
  y: number;
  radius: number;
  color: string;
  label?: string;
  /** A class drawn as a card: its size in pixels, and what it is. */
  card?: { width: number; height: number; stereotype?: string };
}

interface Point2 {
  x: number;
  y: number;
}

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const ARROW_LENGTH = 7;

const escapeXml = (text: string): string => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);
const num = (value: number): string => String(Math.round(value * 100) / 100);

export function toSvg(figure: Figure): string {
  const { width, height } = figure;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="0 0 ${num(width)} ${num(height)}" font-family='${FONT}'>`,
    `<title>${escapeXml(figure.title)}</title>`,
    `<rect width="100%" height="100%" fill="${escapeXml(figure.background)}"/>`,
  ];

  parts.push('<g class="clusters" fill-opacity="0.06" stroke-opacity="0.5">');
  for (const cluster of figure.clusters) {
    parts.push(`<circle cx="${num(cluster.x)}" cy="${num(cluster.y)}" r="${num(cluster.radius)}" fill="${cluster.color}" stroke="${cluster.color}"/>`);
  }
  parts.push('</g>');

  parts.push('<g class="links" fill="none">');
  for (const link of figure.links) parts.push(linkShape(link));
  parts.push('</g>');

  parts.push('<g class="nodes">');
  for (const node of figure.nodes) parts.push(nodeShape(node));
  parts.push('</g>');

  parts.push('<g class="names" text-anchor="middle" fill="#cfd6e6" paint-order="stroke" stroke="' + escapeXml(figure.background) + '" stroke-width="3">');
  for (const cluster of figure.clusters) {
    if (cluster.name) parts.push(`<text x="${num(cluster.x)}" y="${num(cluster.y - cluster.radius - 4)}" font-size="${num(Math.min(18, Math.max(10, cluster.radius / 4)))}">${escapeXml(cluster.name)}</text>`);
  }
  parts.push('</g>', '</svg>');
  return parts.join('\n');
}

function linkShape({ from, to, color, width, opacity, arrow }: FigureLink): string {
  const line = `<line x1="${num(from.x)}" y1="${num(from.y)}" x2="${num(to.x)}" y2="${num(to.y)}" stroke="${color}" stroke-width="${num(width)}" stroke-opacity="${opacity}"/>`;
  if (!arrow) return line;
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const wing = (side: number) => `${num(to.x - ARROW_LENGTH * Math.cos(angle + side))},${num(to.y - ARROW_LENGTH * Math.sin(angle + side))}`;
  return `${line}<polygon points="${num(to.x)},${num(to.y)} ${wing(0.4)} ${wing(-0.4)}" fill="${color}" fill-opacity="${opacity}"/>`;
}

function nodeShape(node: FigureNode): string {
  const { x, y, color, label, card } = node;
  if (card) {
    const text = (content: string, dy: number, size: number, weight = 'normal') =>
      `<text x="${num(x)}" y="${num(y + dy)}" text-anchor="middle" font-size="${size}" font-weight="${weight}" fill="#101318">${escapeXml(content)}</text>`;
    return [
      `<rect x="${num(x - card.width / 2)}" y="${num(y - card.height / 2)}" width="${num(card.width)}" height="${num(card.height)}" rx="3" fill="${color}" stroke="#101318" stroke-opacity="0.4"/>`,
      card.stereotype ? text(`«${card.stereotype}»`, -card.height / 2 + 11, 9) : '',
      label ? text(label, -card.height / 2 + (card.stereotype ? 23 : 14), 11, 'bold') : '',
    ].join('');
  }
  const dot = `<circle cx="${num(x)}" cy="${num(y)}" r="${num(node.radius)}" fill="${color}"/>`;
  if (!label) return dot;
  return `${dot}<text x="${num(x)}" y="${num(y + node.radius + 11)}" text-anchor="middle" font-size="10" fill="#e6e6e6" paint-order="stroke" stroke="#15171c" stroke-width="2.5">${escapeXml(label)}</text>`;
}

/** A page that shows the picture alone, to be panned with the mouse and zoomed with the wheel. */
export function toHtml(figure: Figure): string {
  const title = escapeXml(figure.title);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: ${escapeXml(figure.background)}; }
svg { width: 100%; height: 100%; cursor: grab; touch-action: none; }
svg:active { cursor: grabbing; }
</style>
</head>
<body>
${toSvg(figure).replace(/ width="[^"]*" height="[^"]*"/, ' preserveAspectRatio="xMidYMid meet"')}
<script>
const svg = document.querySelector('svg');
const [x, y, width, height] = svg.viewBox.baseVal ? [svg.viewBox.baseVal.x, svg.viewBox.baseVal.y, svg.viewBox.baseVal.width, svg.viewBox.baseVal.height] : [0, 0, 1, 1];
let view = { x, y, width, height };
const apply = () => svg.setAttribute('viewBox', [view.x, view.y, view.width, view.height].join(' '));
const toWorld = (event) => {
  const box = svg.getBoundingClientRect();
  const scale = Math.max(view.width / box.width, view.height / box.height);
  return { scale, x: view.x + (event.clientX - box.left - (box.width - view.width / scale) / 2) * scale, y: view.y + (event.clientY - box.top - (box.height - view.height / scale) / 2) * scale };
};
svg.addEventListener('wheel', (event) => {
  event.preventDefault();
  const at = toWorld(event);
  const factor = Math.exp(event.deltaY * 0.0015);
  view = { x: at.x - (at.x - view.x) * factor, y: at.y - (at.y - view.y) * factor, width: view.width * factor, height: view.height * factor };
  apply();
}, { passive: false });
let drag = null;
svg.addEventListener('pointerdown', (event) => { drag = { x: event.clientX, y: event.clientY }; svg.setPointerCapture(event.pointerId); });
svg.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const { scale } = toWorld(event);
  view = { ...view, x: view.x - (event.clientX - drag.x) * scale, y: view.y - (event.clientY - drag.y) * scale };
  drag = { x: event.clientX, y: event.clientY };
  apply();
});
svg.addEventListener('pointerup', () => { drag = null; });
</script>
</body>
</html>
`;
}
