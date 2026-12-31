import { Threads } from "@get-bb/plugin";
import { createFakePluginHost, fakeService, startPlugin } from "@get-bb/plugin/testing";
import { expect, it, vi } from "vitest";
import { UsedSkills } from "./contract";
import type { HistoryRow } from "./loads";
import server from "./server";

const step = (seq: number, skill?: string): HistoryRow => ({
  seq,
  type: "item/completed",
  createdAt: seq * 1000,
  data: { item: { type: "toolCall", status: "completed", tool: skill === undefined ? "Edit" : "Skill", arguments: { skill } } },
});

async function start(history: HistoryRow[]) {
  const asked: object[] = [];
  const host = createFakePluginHost({ pluginId: "used-skills" });
  const running = await startPlugin(server, {
    bb: host.bb,
    services: [
      fakeService(Threads, {
        events: {
          list: async (_id: string, at: { afterSeq?: number; beforeSeq?: number; limit: number; order: string }) => {
            asked.push(at);
            const rows = history.filter(({ seq }) => seq > (at.afterSeq ?? -1) && seq < (at.beforeSeq ?? Infinity));
            return (at.order === "desc" ? rows.toReversed() : rows).slice(0, at.limit);
          },
        },
      } as never),
    ],
  } as never);
  return { asked, running, loads: () => running.service(UsedSkills).loads("one") };
}

it("shows the newest first, then fills in the older history", async () => {
  const history = Array.from({ length: 450 }, (_, index) => step(index + 1, index === 0 ? "spec" : index === 449 ? "ship-pr" : undefined));
  const { loads, asked } = await start(history);
  expect((await loads()).loads.map(({ name }) => name)).toContain("ship-pr");
  await vi.waitFor(async () => {
    const all = await loads();
    expect(all.complete).toBe(true);
    expect(all.loads.map(({ name }) => name)).toEqual(["spec", "ship-pr"]);
  });
  const before = asked.length;
  history.push(step(451, "comms"));
  expect((await loads()).loads.at(-1)).toEqual({ seq: 451, name: "comms", at: 451_000 });
  expect(asked.length - before).toBe(1);
});

it("has nothing for a thread without history", async () => {
  const { loads } = await start([]);
  expect(await loads()).toEqual({ loads: [], complete: true });
});
