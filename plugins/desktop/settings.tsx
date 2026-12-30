import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { Preferences } from "./core";
import { setDesktopEnabled, useCompact, useDesktopSwitch } from "./enabled";
import { useDesktopApps } from "./programs/app-window";
import { QuickLaunchSettings } from "./quick-launch-settings";
import type { rpcContract } from "./server";
import { errorMessage } from "./shell/data";

/**
 * The saved desktop preferences, outside the desktop itself, for the Quick Launch choices this page edits.
 */
function usePreferences() {
  const rpc = useRpc<typeof rpcContract>();
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only the newest load may land, and none while a save is in flight: an older response would put back a choice
  // the person just changed, and their next change would build on it.
  const latestLoad = useRef(0);
  const savesInFlight = useRef(0);

  const load = useCallback(() => {
    const request = ++latestLoad.current;
    rpcRef.current.call("snapshot").then(
      (snapshot) => {
        if (request !== latestLoad.current || savesInFlight.current > 0) return;
        setPreferences(snapshot.preferences);
        setError(null);
      },
      (loadError) => setError(errorMessage(loadError)),
    );
  }, []);

  useEffect(load, [load]);
  useRealtime("changed", (payload) => {
    if ((payload as { scope?: unknown } | null)?.scope === "preferences") load();
  });

  const save = (patch: Partial<Preferences>) => {
    setPreferences((current) => (current === null ? current : { ...current, ...patch }));
    savesInFlight.current += 1;
    rpcRef.current
      .call("setPreferences", patch)
      .catch((saveError) => setError(errorMessage(saveError)))
      .finally(() => {
        savesInFlight.current -= 1;
        load();
      });
  };

  return { preferences, error, save };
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
  const { preferences, error, save } = usePreferences();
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
      {preferences === null ? null : (
        <QuickLaunchSettings chosen={preferences.quickLaunch} apps={apps} onChange={(quickLaunch) => save({ quickLaunch })} />
      )}
      {error === null ? null : (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
