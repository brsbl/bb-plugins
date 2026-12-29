// @vitest-environment jsdom
import { Projects, Storage } from "@get-bb/plugin";
import { AgentSkills, Skills } from "@get-bb/plugin/experimental";
import { createFakePluginHost, fakeService, makePluginAgentConfigurationContext, startPlugin } from "@get-bb/plugin/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin/testing/app";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import app from "./app";
import { SkillsOrganizer, type Library } from "./contract";
import server from "./server";
import { setUi } from "./ui/store";

const skill = (name: string, scope = "bb-user") => ({
  id: "id-" + name,
  name,
  description: "About " + name,
  scope,
  filePath: "/nowhere/" + name + "/SKILL.md",
  manageable: true,
});
const listed: Record<string, ReturnType<typeof skill>[]> = {};
let projects: { id: string; kind: string; name: string }[];
beforeEach(() => {
  projects = [
    { id: "personal", kind: "personal", name: "Personal" },
    { id: "moss", kind: "standard", name: "Moss" },
    { id: "away", kind: "standard", name: "Away" },
  ];
  listed.personal = [skill("build"), skill("drum-notes"), skill("from-a-plugin", "plugin")];
  // The user's own skills can be copied into a project's code, also in a folder with another name.
  listed.moss = [skill("release", "bb-project"), skill("build", "provider-project"), skill("notes-copy", "bb-project")];
});
const fakes = () => [
  fakeService(Projects, {
    list: async () => structuredClone(projects),
  } as never),
  fakeService(Skills, {
    list: async ({ projectId }: { projectId: string }) => {
      if (projectId === "away") throw new Error("offline");
      return { skills: listed[projectId] ?? [] };
    },
    getContent: async ({ skillId }: { skillId: string }) => ({
      content: "---\nname: " + (skillId === "id-notes-copy" ? "drum-notes" : skillId.slice(3)) + "\n---\n",
      revision: "1",
    }),
    listFiles: async () => ({ files: ["SKILL.md"], truncated: false }),
    remove: async ({ projectId, skillId }: { projectId: string; skillId: string }) => {
      listed[projectId] = listed[projectId]!.filter(({ id }) => id !== skillId);
    },
  } as never),
];

afterEach(() => {
  cleanup();
  setUi({ tabs: {}, dialog: null, drag: null, over: null });
});

/** The page gets what was found last time, and then what is new. */
const SOON = { timeout: 4_000 };

async function start() {
  const { bb: host, harness } = createFakePluginHost({
    pluginId: "skills-organizer",
    agentSkillIds: ["write-skills"],
    sdk: { threads: { list: async () => [{ id: "planner", title: "Drums", projectId: "personal", parentThreadId: null }] } } as never,
  });
  const bb = await startPlugin(server, { bb: host, services: fakes() });
  const organizer = bb.service(SkillsOrganizer);
  const where = (library: Library) =>
    Object.fromEntries(
      library.skills.map((item) => [item.key, library.categories.find(({ id }) => id === item.categoryId)!.name]),
    );
  const told = async (thread: object, projectId = "personal") =>
    (await harness.resolveAgentConfiguration(makePluginAgentConfigurationContext({ thread, project: { id: projectId } }))).instructions ?? "";
  return { bb, organizer, harness, told, now: async () => where(await organizer.library()) };
}

it("gives every skill a category, also the ones that turn up later", async () => {
  const { bb, organizer, now } = await start();
  await expect.poll(now, SOON).toEqual({ build: "General", "drum-notes": "General", "release@moss": "Moss" });
  const drums = await organizer.addCategory({ name: "Drums", level: "project", parentId: null });
  await organizer.moveSkills({ skills: ["drum-notes"], categoryId: drums.id });
  listed.personal!.push({ ...skill("drum-fills"), description: "Notes on drum fills" });
  await expect.poll(now, SOON).toMatchObject({ "drum-fills": "Drums" });
  await expect(organizer.removeCategory(drums.id)).rejects.toThrow("Every skill needs a category");
  await expect(organizer.addCategory({ name: "drums", level: "project", parentId: null })).rejects.toThrow("already");
  await expect(organizer.moveSkills({ skills: ["nope"], categoryId: drums.id })).rejects.toThrow("Not one of your skills");
  await expect(organizer.deleteSkill({ skill: "drum-fills", id: "another" })).rejects.toThrow("gone");
  await organizer.deleteSkill({ skill: "drum-fills", id: "id-drum-fills" });
  expect(await now()).not.toHaveProperty("drum-fills");
  await bb.stop();
});

it("keeps bb projects of the same name apart", async () => {
  projects.push({ id: "moss2", kind: "standard", name: "Moss" });
  listed.moss2 = [skill("release", "bb-project")];
  const { bb, organizer, now, harness } = await start();
  await expect.poll(now, SOON).toMatchObject({ "release@moss": "Moss", "release@moss2": "Moss" });
  const move = await harness.callAgentTool("skills_organizer", { action: "place", skills: ["release"], category: "Moss" });
  expect(JSON.stringify(move)).toContain("Which release?");
  await organizer.deleteSkill({ skill: "release@moss2", id: "id-release" });
  expect(await now()).toMatchObject({ "release@moss": "Moss" });
  expect(listed.moss2).toEqual([]);
  expect(listed.moss).toHaveLength(3);
  await bb.stop();
});

it("keeps a skill's place when its bb project gets another name", async () => {
  const { bb, organizer, now } = await start();
  await expect.poll(now, SOON).toHaveProperty("release@moss");
  const code = await organizer.addCategory({ name: "Code", level: "discipline", parentId: null });
  await organizer.moveSkills({ skills: ["release"], categoryId: code.id });
  projects[1]!.name = "Garden";
  await expect.poll(async () => (await organizer.library()).bbProjects.map(({ name }) => name), SOON).toContain("Garden");
  expect(await now()).toMatchObject({ "release@moss": "Code" });
  await bb.stop();
});

it("copes with any name that bb allows", async () => {
  projects[1]!.name = " \n".repeat(3) + "A long name\n".repeat(20);
  projects.push({ id: "blank", kind: "standard", name: " " });
  listed.blank = [skill("empty", "bb-project")];
  listed.personal!.push(skill("constructor"));
  const { bb, organizer, now } = await start();
  await expect.poll(now, SOON).toMatchObject({ constructor: "General", "empty@blank": "Project" });
  const { name } = (await organizer.library()).categories.find((item) => item.name.startsWith("A long"))!;
  expect(name).toMatch(/^.{50,60}$/u);
  await expect(organizer.addCategory({ name: "Two\nlines", level: "core", parentId: null })).rejects.toThrow();
  await bb.stop();
});

it("tells each thread its skills, also when nobody has opened the page", async () => {
  const { bb, organizer, told } = await start();
  await expect.poll(() => told({ id: "t1", title: "Fix it" }, "moss"), SOON).toMatch(/for Moss\. Skills it uses: its own \(release\)[^]*core skills: build, drum-notes\./u);
  expect(await told({ id: "t2", title: "Moss: links" })).toContain("skills from other code: release.");
  await organizer.addCategory({ name: "Drums", level: "project", parentId: null });
  // The thread that started this one is older than the plugin.
  await expect.poll(() => told({ id: "t3", title: "Research", parentThreadId: "planner" }), SOON).toContain("for Drums");
  listed.personal!.shift();
  await expect.poll(() => told({ id: "t1", title: "Fix it" }, "moss"), SOON).not.toContain("build");
  await bb.stop();
});

it("connects any number of bb projects to a project", async () => {
  const { bb, organizer, now } = await start();
  await expect.poll(now, SOON).toHaveProperty("release@moss");
  const drums = await organizer.addCategory({ name: "Drums", level: "project", parentId: null });
  const homeOf = async (bbProject: string) => (await organizer.library()).bbProjects.find(({ id }) => id === bbProject)!.categoryId;
  // One of the same name is connected without asking, and stays so when either gets another name.
  const away = await organizer.addCategory({ name: "Away", level: "project", parentId: null });
  await organizer.renameCategory(away.id, { name: "Far" });
  expect(await homeOf("away")).toBe(away.id);
  const connected = async () => (await organizer.library()).bbProjects.filter(({ categoryId }) => categoryId === drums.id).map(({ name }) => name);
  for (const bbProjectId of ["moss", "away"]) await organizer.connectProject({ bbProjectId, projectId: drums.id });
  expect(await connected()).toEqual(["Moss", "Away"]);
  await organizer.connectProject({ bbProjectId: "moss", projectId: null });
  expect(await connected()).toEqual(["Away"]);
  // Someone chose none for Moss, so nothing connects it again.
  listed.moss!.push(skill("links", "bb-project"));
  await organizer.moveSkills({ skills: ["links"], categoryId: drums.id });
  expect(await homeOf("moss")).toBeNull();
  await bb.stop();
});

it("shares only discipline skills", async () => {
  const { bb, organizer } = await start();
  await organizer.library();
  const project = await organizer.addCategory({ name: "Drums", level: "project", parentId: null });
  const code = await organizer.addCategory({ name: "Code", level: "discipline", parentId: null });
  const share = () => organizer.useSkills({ skills: ["build"], projectId: project.id, use: true });
  await expect(share()).rejects.toThrow("Move these to a discipline first");
  await organizer.moveSkills({ skills: ["build"], categoryId: code.id });
  await share();
  expect((await organizer.library()).skills.find(({ key }) => key === "build")!.projects).toEqual([project.id]);
  await bb.stop();
});

it("still gives agents their skills when the saved library can't be read", async () => {
  const bb = await startPlugin(server, {
    services: [...fakes(), fakeService(Storage, { kv: { get: async () => ({ categories: "broken" }), set: async () => {} } } as never)],
  });
  const candidates = ["build", "comms"].map((name) => ({ id: name, name, description: "", scope: "bb-user" as const, pluginId: null }));
  const chosen = await bb.service(AgentSkills).choose({ threadId: "any", projectId: null, providerId: null, candidates });
  expect(chosen).toEqual(["build", "comms"]);
  await expect(bb.service(SkillsOrganizer).library()).rejects.toThrow("can't be read");
  await bb.stop();
});

async function open(subPath: (library: Library) => string, phone = false) {
  vi.stubGlobal("matchMedia", () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }));
  const started = await start();
  const loaded = await loadPluginApp(app);
  await expect.poll(started.now, SOON).toHaveProperty("release@moss");
  const library = await started.organizer.library();
  const page = renderSlot(loaded.navPanels[0]!, { subPath: subPath(library) }, {
    services: started.bb.services,
    sdk: {
      skills: {
        listFiles: async () => ({ files: ["SKILL.md", "references/more.md"], truncated: false }),
        getContent: async ({ path }: { path: string }) => ({ content: "---\nname: x\n---\n# Text of " + path }),
      },
    } as never,
  });
  return { ...started, page };
}

it("opens a skill beside the list that it was opened in", async () => {
  const { bb, page, organizer } = await open((library) => "in/" + library.categories.find(({ name }) => name === "Moss")!.id + "/skill/build");
  const moss = (await organizer.library()).categories.find(({ name }) => name === "Moss")!;
  const reader = within(await page.findByRole("article", { name: "Build" }));
  await reader.findByText(/Text of SKILL.md/u);
  expect(page.queryByText(/name: x/u)).toBeNull();
  expect(reader.getByRole("link", { name: "references/more.md" }).getAttribute("href")).toContain("/in/" + moss.id + "/skill/build/");
  for (const level of ["Core", "Discipline", "Project"]) page.getByRole("region", { name: level });
  const row = page.getByRole("link", { name: "Build" });
  expect(row.getAttribute("aria-current")).toBe("page");
  expect(page.getByRole("link", { name: "Release" }).getAttribute("href")).toContain("/in/" + moss.id + "/skill/");
  expect(row.getAttribute("href")).toMatch(new RegExp("/in/" + moss.id + "$", "u"));
  await bb.stop();
});

it("opens a skill under its name on a phone, and keeps the tabs and the other skills", async () => {
  const { bb, page } = await open((library) => "in/" + library.categories.find(({ name }) => name === "Moss")!.id + "/skill/build", true);
  await page.findByText(/Text of SKILL.md/u);
  expect(page.getByRole("tab", { name: "Core" }).getAttribute("aria-selected")).toBe("true");
  page.getByRole("link", { name: "Drum notes" });
  const name = within(page.getByRole("tabpanel")).getByRole("link", { name: "Build" });
  expect(name.closest("li")!.textContent).toContain("Text of SKILL.md");
  expect(name.getAttribute("href")).toMatch(/\/in\/[^/]+$/u);
  expect(page.getAllByRole("button", { name: /^Options for/u }).map((button) => button.getAttribute("aria-label"))).toEqual(["Options for Build"]);
  const crumbs = within(page.getByRole("navigation", { name: "Breadcrumb" })).getAllByRole("link");
  expect(crumbs.map((link) => link.textContent)).toEqual(["Skills", "Project", "Moss", "Build"]);
  await bb.stop();
});

it("opens a skill in its own category when the page doesn't list it", async () => {
  const { bb, page } = await open(() => "skill/release@moss", true);
  await page.findByText(/Text of SKILL.md/u);
  expect(page.getByRole("tab", { name: "Project" }).getAttribute("aria-selected")).toBe("true");
  await bb.stop();
});

it("goes in to a category and out again, and keeps the ones beside it", async () => {
  const idOf = (library: Library, name: string) => library.categories.find((category) => category.name === name)!.id;
  const { bb, page, organizer } = await open((library) => "in/" + idOf(library, "General") + "/skill/build", true);
  const design = await organizer.addCategory({ name: "Design", level: "core", parentId: null });
  await organizer.moveSkills({ skills: ["drum-notes"], categoryId: design.id });
  const general = "/in/" + idOf(await organizer.library(), "General");
  const other = within(await page.findByRole("region", { name: "Design" }));
  expect(other.getByRole("link", { name: "Drum notes" }).getAttribute("href")).toContain("/in/" + design.id + "/skill/");
  expect(page.getByRole("link", { name: "General", current: true }).closest("section")!.textContent).toContain("Build");
  const out = within(page.getByRole("navigation", { name: "Breadcrumb" })).getAllByRole("link");
  expect(out.map((link) => link.textContent)).toEqual(["Skills", "Core", "General", "Build"]);
  expect(out.slice(0, 3).map((link) => link.getAttribute("href")!.split("/library")[1])).toEqual(["", "/core", general]);
  await bb.stop();
});

it("shows one level on its own", async () => {
  const { bb, page } = await open(() => "core");
  await page.findByRole("link", { name: "Build" });
  page.getByRole("region", { name: "Core" });
  expect(page.queryByRole("region", { name: "Project" })).toBeNull();
  expect(page.queryByRole("link", { name: "Release" })).toBeNull();
  expect(page.getByRole("link", { name: "Build" }).getAttribute("href")).toContain("/core/skill/build");
  await bb.stop();
});

it("shows a project in tabs on a phone, and moves a skill without dragging", async () => {
  const { bb, page, now } = await open((library) => "in/" + library.categories.find(({ name }) => name === "Moss")!.id, true);
  await page.findByRole("link", { name: "Release" });
  fireEvent.click(page.getByRole("tab", { name: "Core" }));
  await page.findByRole("link", { name: "Build" });
  act(() => setUi({ dialog: { kind: "move", key: "build" } }));
  const picker = await page.findByRole("dialog", { name: "Move Build" });
  fireEvent.click(within(picker).getByRole("button", { name: "Moss" }));
  await expect.poll(now).toMatchObject({ build: "Moss" });
  await bb.stop();
});

it("leads to a group that has no skills yet", async () => {
  const { bb, page, organizer } = await open((library) => "in/" + library.categories.find(({ name }) => name === "Moss")!.id);
  const moss = (await organizer.library()).categories.find(({ name }) => name === "Moss")!;
  const group = await organizer.addCategory({ name: "Later", level: "project", parentId: moss.id });
  const link = within(await page.findByRole("region", { name: "Later" })).getByRole("link", { name: "Later" });
  expect(link.getAttribute("href")).toContain("/in/" + group.id);
  await bb.stop();
});

it("moves a held skill only when the finger goes to a category", async () => {
  const { bb, page, now } = await open((library) => "in/" + library.categories.find(({ name }) => name === "Moss")!.id, true);
  const row = await page.findByRole("link", { name: "Release" });
  let under: Element | null = null;
  document.elementFromPoint = () => under;
  const at = (x: number) => ({ touches: [{ clientX: x, clientY: 0 }] });
  const hold = async () => {
    fireEvent.touchStart(row, at(0));
    under = within(await page.findByRole("dialog", { name: "Move Release" })).getByRole("button", { name: "General" });
  };
  await hold();
  fireEvent.touchEnd(row);
  page.getByRole("dialog", { name: "Move Release" });
  expect(await now()).toMatchObject({ "release@moss": "Moss" });
  act(() => setUi({ dialog: null }));
  await hold();
  fireEvent.touchMove(row, at(60));
  fireEvent.touchEnd(row);
  expect(page.queryByRole("dialog", { name: "Move Release" })).toBeNull();
  await expect.poll(now, SOON).toMatchObject({ "release@moss": "General" });
  await bb.stop();
});

it("asks for a category before it makes a skill", async () => {
  const { bb, page } = await open(() => "");
  await page.findByRole("link", { name: "Build" });
  act(() => setUi({ dialog: { kind: "new-skill" } }));
  fireEvent.click(within(await page.findByRole("dialog", { name: "Choose a category" })).getByRole("button", { name: "Moss" }));
  expect(JSON.stringify(page.navigateCalls)).toContain("place it in Project/Moss");
  await bb.stop();
});
