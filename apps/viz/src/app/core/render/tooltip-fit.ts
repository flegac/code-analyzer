const GAP_PX = 21;
const MARGIN_PX = 8;

/**
 * Keeps the tooltip the graph shows on hover inside its container: the graph puts it under the pointer, which cuts it
 * off at the bottom of the screen, so it is moved above the pointer when it would not fit. Returns the way to stop.
 */
export function keepTooltipInside(container: HTMLElement): () => void {
  let adjusting = false;
  const fit = () => {
    const tooltip = container.querySelector<HTMLElement>('.scene-tooltip');
    if (!tooltip || adjusting || tooltip.style.display === 'none' || tooltip.childElementCount === 0) return;
    const room = container.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const pointer = Number.parseFloat(tooltip.style.top) || 0;
    const below = tooltip.style.transform.replace(/,\s*[^,)]*\)$/, `, ${GAP_PX}px)`);
    const above = tooltip.style.transform.replace(/,\s*[^,)]*\)$/, `, calc(-100% - ${GAP_PX}px))`);
    const fitsBelow = room.top + pointer + GAP_PX + box.height <= room.bottom - MARGIN_PX;
    const wanted = fitsBelow || room.top + pointer - GAP_PX - box.height < room.top + MARGIN_PX ? below : above;
    if (wanted === tooltip.style.transform) return;
    adjusting = true;
    tooltip.style.transform = wanted;
    adjusting = false;
  };
  const observer = new MutationObserver(fit);
  observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  return () => observer.disconnect();
}
