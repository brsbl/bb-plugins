import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { setDesktopEnabled, useCompact, useDesktopSwitch } from "./enabled";
import { useDesktopApps } from "./programs/app-window";
import { QuickLaunchSettings } from "./quick-launch-settings";
import type { rpcContract } from "./server";
import { errorMessage } from "./shell/data";

/** The saved Quick Launch, outside the desktop itself, for the choices this page edits. */
function useQuickLaunch() {
  const rpc = useRpc<typeof rpcContract>();
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const [quickLaunch, setQuickLaunch] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Every save sends the whole list, so saves go one at a time and only the newest waiting one is sent. Until they
  // finish, a load would put back a choice the person just changed.
  const latestLoad = useRef(0);
  const saving = useRef(false);
  const waiting = useRef<string[] | null>(null);
  const confirmed = useRef<string[] | null>(null);

  const load = useCallback(() => {
    if (saving.current) return;
    const request = ++latestLoad.current;
    rpcRef.current.call("snapshot").then(
      ({ preferences }) => {
        if (request !== latestLoad.current || saving.current) return;
        confirmed.current = preferences.quickLaunch;
        setQuickLaunch(preferences.quickLaunch);
        setLoadError(null);
      },
      (error) => {
        if (request === latestLoad.current) setLoadError(errorMessage(error));
      },
    );
  }, []);

  useEffect(load, [load]);
  useRealtime("changed", (payload) => {
    if ((payload as { scope?: unknown } | null)?.scope === "preferences") load();
  });

  const save = async (next: string[]) => {
    setQuickLaunch(next);
    setSaveError(null);
    waiting.current = next;
    if (saving.current) return;
    saving.current = true;
    while (waiting.current !== null) {
      const sending: string[] = waiting.current;
      waiting.current = null;
      try {
        await rpcRef.current.call("setPreferences", { quickLaunch: sending });
        confirmed.current = sending;
      } catch (error) {
        // A newer choice is about to be sent and carries this one with it.
        if (waiting.current !== null) continue;
        setQuickLaunch(confirmed.current);
        setSaveError(`Your last change wasn’t saved. ${errorMessage(error)}`);
      }
    }
    saving.current = false;
    load();
  };

  return { quickLaunch, error: saveError ?? loadError, save };
}

function Switch({
  id,
  describedBy,
  checked,
  onChange,
}: {
  id: string;
  describedBy: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const state = checked ? "checked" : "unchecked";
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={describedBy}
      data-state={state}
      className="inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border border-transparent shadow-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[state=checked]:bg-foreground data-[state=unchecked]:border-input data-[state=unchecked]:bg-muted"
      onClick={() => onChange(!checked)}
    >
      <span
        aria-hidden
        data-state={state}
        className="pointer-events-none block size-3 rounded-full bg-background transition-transform data-[state=checked]:translate-x-3 data-[state=unchecked]:bg-foreground"
      />
    </button>
  );
}

/** Desktop's section on its plugin settings page, the one surface a phone can reach. */
export function DesktopSettings() {
  const id = useId();
  const compact = useCompact();
  const shown = useDesktopSwitch();
  const apps = useDesktopApps();
  const { quickLaunch, error, save } = useQuickLaunch();
  return (
    <div className="grid gap-6">
      {compact ? (
        <p className="text-sm text-muted-foreground">
          Desktop needs a wider screen, so it won’t show on this phone. Changes here apply on your computer.
        </p>
      ) : (
        <div className="flex items-center justify-between gap-5 rounded-lg border border-border bg-card p-3.5">
          <div className="min-w-0">
            <label htmlFor={`${id}-shown`} className="text-sm text-foreground">
              Show Desktop on the home page
            </label>
            <p id={`${id}-scope`} className="mt-0.5 text-xs text-muted-foreground">
              In this browser only
            </p>
          </div>
          <Switch id={`${id}-shown`} describedBy={`${id}-scope`} checked={shown} onChange={setDesktopEnabled} />
        </div>
      )}
      {quickLaunch === null ? null : (
        <QuickLaunchSettings chosen={quickLaunch} apps={apps} onChange={(next) => void save(next)} />
      )}
      {error === null ? null : (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
