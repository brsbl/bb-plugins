// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopSettings } from "./settings";

interface Save {
  quickLaunch: string[];
  settle: (error?: Error) => Promise<void>;
}
const server = vi.hoisted(() => ({ call: (_method: string, _input?: unknown): Promise<unknown> => Promise.resolve() }));
vi.mock("@get-bb/plugin-sdk/app", () => ({
  useRpc: () => ({ call: (method: string, input?: unknown) => server.call(method, input) }),
  useRealtime: () => {},
  useBbNavigate: () => ({}),
  useSdk: () => ({}),
}));

let stored: string[];
let saves: Save[];
let compact: boolean;

beforeEach(() => {
  stored = ["threads"];
  saves = [];
  compact = false;
  server.call = (method, input) => {
    if (method === "snapshot") return Promise.resolve({ preferences: { quickLaunch: stored } });
    const { quickLaunch } = input as { quickLaunch: string[] };
    return new Promise((resolve, reject) => {
      saves.push({
        quickLaunch,
        settle: (error) =>
          act(async () => {
            if (error === undefined) {
              stored = quickLaunch;
              resolve(null);
            } else reject(error);
          }),
      });
    });
  };
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: compact, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const shortcuts = () => screen.queryAllByRole("button", { name: /^Remove / }).map((button) => button.getAttribute("aria-label")!.slice(7));
const open = () => act(async () => { render(<DesktopSettings />); });

it("sends fast changes one at a time, newest last", async () => {
  await open();
  press("Add Paint");
  press("Add Search");
  press("Add Skills");
  expect(saves.map((save) => save.quickLaunch)).toEqual([["threads", "paint"]]);
  await saves[0]!.settle();
  expect(saves.map((save) => save.quickLaunch)).toEqual([["threads", "paint"], ["threads", "paint", "search", "skills"]]);
  await saves[1]!.settle();
  expect(shortcuts()).toEqual(["My Threads", "Paint", "Search", "Skills"]);
  expect(stored).toEqual(["threads", "paint", "search", "skills"]);
});

it("puts back a change that wasn't saved, and keeps saying so", async () => {
  await open();
  press("Add Paint");
  await saves[0]!.settle(new Error("offline"));
  expect(shortcuts()).toEqual(["My Threads"]);
  expect(screen.getByRole("alert").textContent).toContain("wasn’t saved");
  press("Add Paint");
  expect(screen.queryByRole("alert")).toBeNull();
  await saves[1]!.settle();
  expect(shortcuts()).toEqual(["My Threads", "Paint"]);
});

it("offers the home page switch only where the desktop can show", async () => {
  await open();
  expect(screen.getByRole("switch", { name: "Show Desktop on the home page" })).toBeTruthy();
  cleanup();
  compact = true;
  await open();
  expect(screen.queryByRole("switch")).toBeNull();
});
