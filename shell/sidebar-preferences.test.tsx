// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSidebarPreferences } from "./data";

type Plugins = Parameters<typeof useSidebarPreferences>[0];
const answer = (organizationMode: string) => ({ preferences: { organizationMode } });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("keeps the last answer when a read fails", async () => {
  const callRpc = vi.fn().mockResolvedValueOnce(answer("project")).mockRejectedValue(new Error("offline"));
  const plugins = { callRpc } as unknown as Plugins;
  const { result } = renderHook(() => useSidebarPreferences(plugins));
  await act(async () => {});
  expect(result.current?.organize).toBe("project");
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(callRpc).toHaveBeenCalledTimes(2);
  expect(result.current?.organize).toBe("project");
});

it("waits for a slow answer instead of asking again", async () => {
  let settle: (value: unknown) => void = () => {};
  const callRpc = vi.fn(() => new Promise((resolve) => { settle = resolve; }));
  const plugins = { callRpc } as unknown as Plugins;
  const { result } = renderHook(() => useSidebarPreferences(plugins));
  await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
  expect(callRpc).toHaveBeenCalledTimes(1);
  await act(async () => { settle(answer("machine")); });
  expect(result.current?.organize).toBe("machine");
});
