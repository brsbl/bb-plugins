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

/** bb's page beside the sidebar. */
export const PAGE = '[data-sidebar="inset"]';
const PHONE_SIDEBAR = '[data-sidebar="panel"]';

/**
 * On phones the sidebar stays in place and the page slides right to reveal it, so a closed sidebar is covered, not
 * off-screen. The page moves before bb marks it open, and slides left for the panel on the other side.
 */
export function sidebarCovered(page: HTMLElement | null) {
  if (!page?.isConnected || page.dataset.sidebarShelf === undefined) return false;
  const slid = parseFloat(page.style.translate);
  if (slid > 0) return false;
  // Dragged back to the start: bb still says open. With a transition, the page is only on its way there.
  return page.dataset.sidebarShelf === "closed" || (slid === 0 && page.style.transition.startsWith("none"));
}

export const inPhoneSidebar = (target: Element) => target.closest(PHONE_SIDEBAR) !== null;
