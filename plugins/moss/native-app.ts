/**
 * Whether this bb page runs inside the bb phone app, and on which platform.
 *
 * The app injects its shell bridge into bb's own pages as `window.bb.native`,
 * with the platform it runs on (bb's @bb/mobile-bridge handshake). A browser
 * has no bridge, Safari on an iPhone included.
 */
export type BbPhoneApp = "ios" | "android";

export function bbPhoneApp(view: Window | undefined = typeof window === "undefined" ? undefined : window): BbPhoneApp | null {
  const root = (view as unknown as { bb?: unknown } | undefined)?.bb;
  if (typeof root !== "object" || root === null) return null;
  const native = (root as { native?: unknown }).native;
  if (typeof native !== "object" || native === null) return null;
  const bridge = native as { post?: unknown; request?: unknown; subscribe?: unknown; platform?: unknown };
  if (typeof bridge.post !== "function" || typeof bridge.request !== "function" || typeof bridge.subscribe !== "function") return null;
  return bridge.platform === "ios" || bridge.platform === "android" ? bridge.platform : null;
}
