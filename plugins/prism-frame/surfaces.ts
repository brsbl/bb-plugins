export const FRAME = '.group\\/sidebar-wrapper';
const RAIL = '[data-testid="app-nav-rail"]:not([data-framed] *)';
/** Elements whose arrival or removal can change the surfaces. */
export const SURFACE_HOOKS = `${FRAME}[data-framed], ${RAIL}`;

/**
 * A framed shell is already behind the rail, Settings and rounded cards. Without a frame (phones and browser windows)
 * the rail and Settings are separate rows of one grid, so the grid holds a single layer that spans both.
 * Older bb has no such grid; there the rail holds the layer itself.
 */
export function findSurfaces(root: ParentNode): Map<Element, "frame" | "column" | "rail"> {
  const surfaces = new Map<Element, "frame" | "column" | "rail">();
  for (const element of root.querySelectorAll(SURFACE_HOOKS)) {
    const grid = element.closest('[data-testid="sidebar-navigation-rail"]')?.parentElement;
    if (element.matches(FRAME)) surfaces.set(element, "frame");
    else if (grid) surfaces.set(grid, "column");
    else surfaces.set(element, "rail");
  }
  return surfaces;
}
