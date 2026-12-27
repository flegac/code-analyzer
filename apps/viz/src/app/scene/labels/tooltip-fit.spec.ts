import { describe, expect, it } from 'vitest';

import { keepTooltipInside } from './tooltip-fit';

const rect = (top: number, height: number): DOMRect => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) });

function setup(pointer: number, tooltipHeight: number) {
  const container = document.createElement('div');
  const tooltip = document.createElement('div');
  tooltip.className = 'scene-tooltip';
  tooltip.append(document.createElement('span'));
  container.append(tooltip);
  document.body.append(container);
  container.getBoundingClientRect = () => rect(0, 600);
  tooltip.getBoundingClientRect = () => rect(pointer + 21, tooltipHeight);
  const stop = keepTooltipInside(container);
  tooltip.style.top = `${pointer}px`;
  tooltip.style.transform = 'translate(-20%, 21px)';
  return { tooltip, stop };
}

describe('keepTooltipInside', () => {
  it('moves the tooltip above the pointer when it would be cut at the bottom', async () => {
    const { tooltip, stop } = setup(560, 200);
    await Promise.resolve();
    expect(tooltip.style.transform).toContain('calc(-100%');
    stop();
  });

  it('leaves the tooltip under the pointer when it fits', async () => {
    const { tooltip, stop } = setup(100, 200);
    await Promise.resolve();
    expect(tooltip.style.transform).toBe('translate(-20%, 21px)');
    stop();
  });
});
