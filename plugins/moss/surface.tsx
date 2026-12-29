import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { MouseEvent, ReactNode } from "react";
import { useBbNavigate, useSettings } from "@get-bb/plugin-sdk/app";

import { mossFrameHost } from "./frame-host";
import type { FrameHostSnapshot, MossFrameHost } from "./frame-host";
import { SITE_SETTING, parseMossSite } from "./site";
import type { MossSite } from "./site";

export function useMossSite(): MossSite {
  const { values, isLoading } = useSettings();
  const raw = values?.[SITE_SETTING];
  const ready = !isLoading && values !== undefined;
  return useMemo<MossSite>(() => (ready ? parseMossSite(raw) : { kind: "loading" }), [ready, raw]);
}

function useFrameHost(host: MossFrameHost): FrameHostSnapshot {
  return useSyncExternalStore(host.subscribe, host.getSnapshot, host.getSnapshot);
}

/** Keeps the frame host pointed at the configured site. */
function useSiteOrigin(host: MossFrameHost, site: MossSite): void {
  const origin = site.kind === "ok" ? site.origin : null;
  const settled = site.kind !== "loading";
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

export function OpenInBrowser({ origin, label = "Open in browser" }: { origin: string; label?: string }) {
  return (
    <a className="moss-button" href={`${origin}/`} target="_blank" rel="noopener noreferrer">
      {label}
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
 * Where Moss shows: a placeholder the shared frame is laid over. Everything it
 * draws itself sits underneath the frame and shows only when the frame is
 * hidden or still blank.
 */
export function MossSurface({ host = mossFrameHost }: { host?: MossFrameHost }) {
  const site = useMossSite();
  useSiteOrigin(host, site);
  const snapshot = useFrameHost(host);
  const slotRef = useRef<HTMLDivElement>(null);
  const [slotId, setSlotId] = useState<number | null>(null);
  const configured = site.kind === "ok";

  useLayoutEffect(() => {
    const element = slotRef.current;
    if (!configured || element === null) return;
    const id = host.registerSlot(element);
    setSlotId(id);
    return () => {
      host.unregisterSlot(id);
      setSlotId(null);
    };
  }, [configured, host]);

  const isActive = slotId !== null && snapshot.activeSlotId === slotId;
  let content: ReactNode = null;
  if (site.kind === "unset") {
    content = (
      <Message actions={<SettingsLink />}>
        To open Moss here, set the Moss site address in this plugin's settings.
      </Message>
    );
  } else if (site.kind === "invalid") {
    content = (
      <Message actions={<SettingsLink />}>
        {`The Moss site address in settings ${site.reason}.`}
      </Message>
    );
  } else if (site.kind === "ok" && slotId !== null && !isActive) {
    content = (
      <Message actions={<button type="button" className="moss-button" onClick={() => host.activateSlot(slotId)}>Show Moss here</button>}>
        Moss is open in another pane.
      </Message>
    );
  } else if (site.kind === "ok" && snapshot.status === "failed") {
    content = (
      <Message
        actions={
          <>
            <OpenInBrowser origin={site.origin} />
            <button type="button" className="moss-button moss-button-quiet" onClick={() => host.retry()}>
              Try again
            </button>
          </>
        }
      >
        {`Moss didn't load from ${site.hostname}.`}
      </Message>
    );
  } else if (site.kind === "ok" && snapshot.status === "loaded") {
    // Only seen if the framed page paints nothing, as when a site refuses to
    // be framed: a frame from another site can't say why it is blank.
    content = (
      <p className="moss-loading">
        If Moss stays blank, it may not allow being shown inside bb. Open it in your browser instead.
      </p>
    );
  } else if (site.kind === "ok") {
    content = <p className="moss-loading">Loading Moss…</p>;
  }

  return (
    <div
      ref={slotRef}
      className="moss-surface"
      data-moss-slot={isActive ? "active" : ""}
      data-moss-status={snapshot.status}
      aria-owns={isActive ? host.containerId : undefined}
    >
      {content}
    </div>
  );
}

/** The thread panel tab: a slim row with the escape hatch, then Moss. */
export function MossTab() {
  const site = useMossSite();
  return (
    <div className="moss-tab">
      {site.kind === "ok" ? (
        <div className="moss-bar">
          <span className="moss-bar-host" title={site.origin}>{site.hostname}</span>
          <OpenInBrowser origin={site.origin} />
        </div>
      ) : null}
      <MossSurface />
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
  const site = useMossSite();
  return site.kind === "ok" ? <OpenInBrowser origin={site.origin} /> : null;
}
