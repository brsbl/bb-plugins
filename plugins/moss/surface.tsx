import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MouseEvent, ReactNode } from "react";
import { useBbNavigate, useSettings } from "@get-bb/plugin-sdk/app";

import { mossFrameHost } from "./frame-host";
import { bbPhoneApp } from "./native-app";
import type { FrameHostSnapshot, MossFrameHost } from "./frame-host";
import { resolveMossSite } from "./site";
import type { MossSite } from "./site";

// The last site read successfully in this window, kept through failed reads.
let lastRead: MossSite | null = null;

export function useMossSite(): MossSite {
  const { values, isLoading } = useSettings();
  const site = resolveMossSite({ values, isLoading }, lastRead, window.location.origin);
  if (values !== undefined) lastRead = site;
  return site;
}

function useFrameHost(host: MossFrameHost): FrameHostSnapshot {
  return useSyncExternalStore(host.subscribe, host.getSnapshot, host.getSnapshot);
}

/** Keeps the frame host pointed at the configured site. */
function useSiteOrigin(host: MossFrameHost, site: MossSite): void {
  const origin = site.kind === "ok" ? site.origin : null;
  const settled = site.kind !== "loading" && site.kind !== "unavailable";
  useEffect(() => {
    if (settled) host.setOrigin(origin);
  }, [host, origin, settled]);
}

/**
 * Mounted once per bb window. It owns the frame's lifetime: when the plugin is
 * turned off or reloaded, the frame goes with it.
 */
export function MossFrameOwner({ host = mossFrameHost }: { host?: MossFrameHost }) {
  const site = useMossSite();
  useSiteOrigin(host, site);
  useEffect(() => {
    host.start(document);
    return () => host.stop();
  }, [host]);
  return null;
}

/**
 * The bb iPhone app hands any frame from another site to Safari instead of
 * showing it, so there Moss is never framed: the page offers Moss in the
 * browser. Read on each render, so a bridge the app sets up late still counts.
 * Without the bridge the frame is made, and a slow load says so above it.
 */
const inIphoneAppNow = (): boolean => bbPhoneApp() === "ios";

/** Opens the Moss site in the browser, the way out when Moss can't show here. */
function OpenMoss({ origin }: { origin: string }) {
  return (
    <a className="moss-button" href={`${origin}/`} target="_blank" rel="noopener noreferrer">
      Open Moss
    </a>
  );
}

export function OpenInBrowser({ origin }: { origin: string }) {
  return (
    <a className="moss-button" href={`${origin}/`} target="_blank" rel="noopener noreferrer">
      Open in browser
    </a>
  );
}

function SettingsLink() {
  const navigate = useBbNavigate();
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate.experimental_toSettings();
  };
  return (
    <a className="moss-button" href={navigate.experimental_settingsHref()} onClick={open}>
      Open Moss settings
    </a>
  );
}

function Message({ children, actions }: { children: string; actions?: ReactNode }) {
  return (
    <div className="moss-message" role="status">
      <p>{children}</p>
      {actions === undefined ? null : <div className="moss-actions">{actions}</div>}
    </div>
  );
}

/**
 * Where Moss shows: a placeholder the shared frame is laid over. bb keeps a
 * closed panel's tab mounted; the host skips placeholders that aren't
 * showing, so a hidden one never holds the frame.
 */
export function MossSurface({ host = mossFrameHost, inIphoneApp = inIphoneAppNow() }: { host?: MossFrameHost; inIphoneApp?: boolean }) {
  const site = useMossSite();
  useSiteOrigin(host, site);
  const snapshot = useFrameHost(host);
  const slotRef = useRef<HTMLDivElement>(null);
  const [slotId, setSlotId] = useState<number | null>(null);
  const offered = site.kind === "ok" && !inIphoneApp;

  useLayoutEffect(() => {
    const element = slotRef.current;
    if (!offered || element === null) return;
    const id = host.registerSlot(element);
    setSlotId(id);
    return () => {
      host.unregisterSlot(id);
      setSlotId(null);
    };
  }, [offered, host]);

  const isShown = slotId !== null && snapshot.shownSlotId === slotId;
  let content: ReactNode = null;
  if (site.kind === "unavailable") {
    content = <Message actions={<SettingsLink />}>bb couldn't read the Moss settings. Check them, or reload bb.</Message>;
  } else if (site.kind === "unset") {
    content = <Message actions={<SettingsLink />}>To open Moss here, set the Moss site address in this plugin's settings.</Message>;
  } else if (site.kind === "invalid") {
    content = <Message actions={<SettingsLink />}>{`The Moss site address in settings ${site.reason}.`}</Message>;
  } else if (site.kind === "ok" && inIphoneApp) {
    content = <Message actions={<OpenMoss origin={site.origin} />}>The bb iPhone app can't show Moss inside bb yet.</Message>;
  } else if (site.kind === "ok" && slotId !== null && snapshot.shownSlotId !== null && !isShown) {
    content = (
      <Message actions={<button type="button" className="moss-button" onClick={() => host.activateSlot(slotId)}>Show Moss here</button>}>
        Moss is open in another pane.
      </Message>
    );
  } else if (site.kind === "ok") {
    // Under the frame: seen only while Moss paints nothing, as when a site
    // refuses to be framed. Open in browser above is the accessible path.
    content = (
      <p className="moss-loading" aria-hidden="true">
        {snapshot.status === "loaded"
          ? "If Moss stays blank, it may not allow being shown inside bb. Open it in your browser instead."
          : "Loading Moss…"}
      </p>
    );
  }

  // A slow load is said in a row above the frame. The frame stays as it was,
  // still usable and focused if it was, and only gets shorter.
  const holdsFrame = slotId !== null && (isShown || snapshot.shownSlotId === null);
  const slow = holdsFrame && snapshot.status === "slow";
  return (
    <>
      {slow && site.kind === "ok" ? (
        <div className="moss-bar" role="status">
          <span>Moss is taking a while to load.</span>
          <OpenMoss origin={site.origin} />
        </div>
      ) : null}
      <div
        ref={slotRef}
        className="moss-surface"
        data-moss-slot={isShown ? "shown" : ""}
        data-moss-status={snapshot.status}
        // Keyboard users reach Moss through the slot: the frame itself sits
        // outside bb's layout, so a panel's Tab order can't contain it.
        tabIndex={isShown ? 0 : undefined}
        aria-label={isShown ? "Moss" : undefined}
        onFocus={(event) => {
          if (event.target === event.currentTarget && slotId !== null) host.focusFrame(slotId);
        }}
      >
        {content}
      </div>
    </>
  );
}

/** The thread panel tab: a slim row with the escape hatch, then Moss. */
export function MossTab() {
  return <MossTabView />;
}

/** MossTab, with where it runs given rather than read, for tests. */
export function MossTabView({ inIphoneApp = inIphoneAppNow() }: { inIphoneApp?: boolean }) {
  const site = useMossSite();
  return (
    <div className="moss-tab">
      {site.kind === "ok" ? (
        <div className="moss-bar">
          <span className="moss-bar-host" title={site.origin}>{site.hostname}</span>
          {inIphoneApp ? null : (
            <span className="moss-bar-actions">
              <OpenInBrowser origin={site.origin} />
            </span>
          )}
        </div>
      ) : null}
      <MossSurface inIphoneApp={inIphoneApp} />
    </div>
  );
}

/** The full page from bb's navigation. */
export function MossPage() {
  return (
    <div className="moss-page">
      <MossSurface />
    </div>
  );
}

/** The page's title bar keeps the escape hatch, docked in bb's own chrome. */
export function MossPageHeader() {
  return <MossPageHeaderView />;
}

/** MossPageHeader, with where it runs given rather than read, for tests. */
export function MossPageHeaderView({ inIphoneApp = inIphoneAppNow() }: { inIphoneApp?: boolean }) {
  const site = useMossSite();
  // In the iPhone app the page itself offers Open Moss.
  return site.kind === "ok" && !inIphoneApp ? (
    <span className="moss-bar-actions">
      <OpenInBrowser origin={site.origin} />
    </span>
  ) : null;
}
