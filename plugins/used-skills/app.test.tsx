// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin/testing/app";
import { fakeService } from "@get-bb/plugin/testing";
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import app from "./app";
import { UsedSkills, type Load } from "./contract";

afterEach(cleanup);

const at = (day: number, hour: number) => {
  const date = new Date();
  date.setDate(date.getDate() + day);
  return date.setHours(hour, 0, 0, 0);
};
const show = async (loads: Load[], complete = true) => {
  const loaded = await loadPluginApp(app);
  return renderSlot(loaded.threadInfoSections[0]!, { threadId: "one", projectId: "p", environment: null }, {
    services: [fakeService(UsedSkills, { loads: async () => ({ loads, complete }) } as never)],
  });
};

it("lists skills in order under their day", async () => {
  const view = await show([
    { seq: 1, name: "spec", at: at(-1, 9) },
    { seq: 2, name: "design", at: at(0, 0) },
    { seq: 3, name: "design", at: at(0, 0) },
  ]);
  await view.findByText("spec");
  expect(view.getAllByRole("region").slice(-2).map((day) => day.getAttribute("aria-label"))).toEqual(["Yesterday", "Today"]);
  expect(view.getAllByRole("listitem").map((row) => row.textContent)).toEqual([expect.stringMatching(/^spec\d/), expect.stringContaining("design2 times")]);
});

it("shows the latest skills of a long thread until asked for all of them", async () => {
  const loads = Array.from({ length: 12 }, (_, index) => ({ seq: index, name: "skill-" + index, at: at(0, 0) + index }));
  const view = await show(loads);
  await view.findByText("skill-11");
  expect(view.queryByText("skill-0")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "4 earlier" }));
  expect(view.getAllByRole("listitem")).toHaveLength(12);
});

it("says in the Info tab when no skill was loaded", async () => {
  expect(await (await show([])).findByText("None yet")).toBeTruthy();
});
