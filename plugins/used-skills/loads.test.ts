import { expect, it } from "vitest";
import { factsIn, settle, skillsInCommand, type HistoryRow } from "./loads";

const row = (type: string, data: object, seq = 1): HistoryRow => ({ seq, type, createdAt: 5, data });
const names = (rows: HistoryRow[], provider = "claude-code") => settle(rows.flatMap((each) => factsIn(each, provider))).flatMap(({ name, request }) => (request === undefined ? [name] : []));
const item = (value: object) => names([row("item/completed", { item: { status: "completed", ...value } })]);

it("reads the skill tools of Claude and bb's own agent", () => {
  expect(item({ type: "toolCall", tool: "Skill", arguments: { skill: "bb-global-skills:slop-cop" } })).toEqual(["slop-cop"]);
  expect(item({ type: "toolCall", tool: "Skill", arguments: { skill: "pdf:review" } })).toEqual(["pdf:review"]);
  expect(item({ type: "toolCall", tool: "skill", arguments: { name: "comms" } })).toEqual(["comms"]);
  expect(item({ type: "toolCall", tool: "skill", arguments: {} })).toEqual([]);
  expect(item({ type: "toolCall", tool: "skill", arguments: { name: "comms", file: "references/more.md" } })).toEqual([]);
  expect(item({ type: "toolCall", tool: "skill", status: "failed", arguments: { name: "comms" } })).toEqual([]);
  expect(item({ type: "toolCall", tool: "skill", server: "other", arguments: { name: "javascript" } })).toEqual([]);
});

const asked = (text: string, picked: string[], seq = 1) =>
  row("client/turn/requested", {
    requestId: "r" + seq,
    input: [{ type: "text", text, mentions: picked.map((name) => ({ start: text.indexOf("/" + name), end: text.indexOf("/" + name) + name.length + 1, resource: { kind: "command", trigger: "/", source: "skill", name } })) }],
  }, seq);
const accepted = (request: number, seq: number) => row("turn/input/accepted", { clientRequestId: "r" + request }, seq);

it("counts a slash command once the agent accepted the message", () => {
  expect(names([asked("/spec a page", ["spec"])])).toEqual([]);
  expect(names([asked("/spec a page", ["spec"]), accepted(1, 2)])).toEqual(["spec"]);
  expect(names([asked("/spec a page", ["spec"]), asked("/spec a page", ["spec"], 3), accepted(3, 4)])).toEqual(["spec"]);
});

it("counts only slash commands that the agent opens as a skill", () => {
  const both = [asked("Use /spec and /comms", ["spec", "comms"]), accepted(1, 2)];
  expect(names(both, "codex")).toEqual(["spec", "comms"]);
  expect(names(both, "claude-code")).toEqual([]);
  expect(names([asked("/spec a page", ["spec"]), accepted(1, 2)], "bb-harness")).toEqual([]);
  expect(names([asked("the text changed", ["spec"]), accepted(1, 2)], "codex")).toEqual([]);
});

it("drops loads that were edited away, and keeps the ones after the edit", () => {
  const load = (seq: number, skill: string) => row("item/completed", { item: { status: "completed", type: "toolCall", tool: "Skill", arguments: { skill } } }, seq);
  const edit = row("system/operation", { operation: "edit_message", metadata: { cutoffSequence: 2 } }, 4);
  expect(names([load(1, "spec"), load(3, "design"), edit, load(5, "comms")])).toEqual(["spec", "comms"]);
});

const printed = (...skills: string[]) => skills.map((name) => "---\nname: " + name + "\n---\n# Title\n").join("");

it.each([
  ['/bin/bash -lc "cat /srv/agent/.bb/runtime/global-skills/9fbc1f/skills/{slop-cop,comms}/SKILL.md; git diff"', ["slop-cop", "comms"]],
  ["/bin/bash -lc 'cat /srv/agent/.codex/skills/.system/imagegen/SKILL.md'", ["imagegen"]],
  ["cat $CODEX_HOME/skills/imagegen/SKILL.md", ["imagegen"]],
  ["cd work && cat ~/.bb/skills/playback/SKILL.md 2>/dev/null", ["playback"]],
  ["sed -n '1,220p' ~/.agents/skills/spec/SKILL.md", ["spec"]],
  ["cat ~/.bb/skills/spec/SKILL.md ~/.bb/skills/design/SKILL.md ~/.bb/skills/spec/SKILL.md", ["spec", "design", "spec"]],
])("counts a skill printed in full: %s", (command, skills) => {
  const aggregatedOutput = printed(...skills);
  expect(item({ type: "commandExecution", command, aggregatedOutput, exitCode: 0 })).toEqual(skills);
  expect(item({ type: "commandExecution", command, aggregatedOutput, exitCode: 1 })).toEqual([]);
  // The command says it, but nothing was printed.
  expect(item({ type: "commandExecution", command, aggregatedOutput: "", exitCode: 0 })).toEqual([]);
});

it.each([
  "cat ~/.bb/skills/playback/SKILL.md | wc -c",
  "grep -n exam ~/.bb/skills/playback/SKILL.md",
  "sed -n 1,30p ~/.bb/skills/playback/SKILL.md",
  "sed -i 's/a/b/' ~/.bb/skills/playback/SKILL.md",
  "cat draft.md > ~/.bb/skills/playback/SKILL.md",
  "cat skills/playback/SKILL.md",
  "cat /work/plugins/organizer/skills/playback/SKILL.md",
  "cat /work/.fixtures/skills/playback/SKILL.md",
  "ls ~/.bb/skills; cat README.md",
])("doesn't count a skill that is searched, edited or being written: %s", (command) => {
  expect(skillsInCommand(command, printed("playback"))).toEqual([]);
});

it("ignores a command with many alternatives without trying them all", () => {
  const started = performance.now();
  expect(skillsInCommand("cat ~/.bb/" + "{a,b}/".repeat(5000) + "skills/spec/SKILL.md", printed("spec"))).toEqual([]);
  expect(skillsInCommand("cat " + "/.bb/skills/".repeat(5000) + "SKILL.md", printed("spec"))).toEqual([]);
  expect(performance.now() - started).toBeLessThan(500);
});
