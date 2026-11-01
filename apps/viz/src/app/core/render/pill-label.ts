import * as THREE from 'three';

export interface PillStyle {
  /** Background of the pill, any css colour. */
  fill: string;
  /** Outline, none when absent. */
  stroke?: string;
  text: string;
  fontPx: number;
}

export interface Pill {
  texture: THREE.CanvasTexture;
  /** Width over height. */
  aspect: number;
}

/** A name in a rounded box, drawn on a canvas: it reads on any background. */
export function pillTexture(label: string, { fill, stroke, text, fontPx }: PillStyle): Pill {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  const font = `700 ${fontPx}px system-ui, sans-serif`;
  context.font = font;
  const padding = fontPx * 0.45;
  const border = Math.max(2, fontPx * 0.06);
  canvas.width = Math.ceil(context.measureText(label).width + 2 * padding + 2 * border);
  canvas.height = Math.ceil(fontPx * 1.5 + 2 * border);

  context.font = font;
  context.textBaseline = 'middle';
  context.beginPath();
  context.roundRect(border / 2, border / 2, canvas.width - border, canvas.height - border, canvas.height / 2.6);
  context.fillStyle = fill;
  context.fill();
  if (stroke) {
    context.lineWidth = border;
    context.strokeStyle = stroke;
    context.stroke();
  }
  context.fillStyle = text;
  context.fillText(label, padding + border, canvas.height / 2 + fontPx * 0.04);
  return { texture: new THREE.CanvasTexture(canvas), aspect: canvas.width / canvas.height };
}

/** Black or white, whichever reads better on `color`. */
export function readableOn(color: string): string {
  const { r, g, b } = new THREE.Color(color);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.55 ? '#14161c' : '#ffffff';
}
