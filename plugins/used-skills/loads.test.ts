import { expect, it } from "vitest";
import { dayLabel, daysOf, loadsIn, skillsInCommand } from "./loads";

const item = (value: object) => loadsIn({ seq: 1, type: "item/completed", createdAt: 5, data: { item: { status: "completed", ...value } } }).map(({ name }) => name);

it("reads the skill tools of Claude and bb's own agent", () => {
  expect(item({ type: "toolCall", tool: "Skill", arguments: { skill: "bb-global-skills:slop-cop" } })).toEqual(["slop-cop"]);
  expect(item({ type: "toolCall", tool: "skill", arguments: { name: "comms" } })).toEqual(["comms"]);
  expect(item({ type: "toolCall", tool: "skill", arguments: {} })).toEqual([]);
  expect(item({ type: "toolCall", tool: "skill", arguments: { name: "comms", file: "references/more.md" } })).toEqual([]);
  expect(item({ type: "toolCall", tool: "skill", status: "failed", arguments: { name: "comms" } })).toEqual([]);
});

it("counts a skill that the person starts with a slash command", () => {
  const data = { input: [{ type: "text", text: "/spec", mentions: [{ resource: { kind: "command", trigger: "/", name: "spec", source: "skill" } }] }] };
  expect(loadsIn({ seq: 3, type: "client/turn/requested", createdAt: 5, data })).toEqual([{ seq: 3, name: "spec", at: 5 }]);
  expect(loadsIn({ seq: 3, type: "client/turn/requested", createdAt: 5, data: { kind: "command", name: "clear", source: "command" } })).toEqual([]);
});

it.each([
  ['/bin/bash -lc "cat /srv/agent/.bb/runtime/global-skills/9fbc1f/skills/{slop-cop,comms}/SKILL.md; git diff"', ["slop-cop", "comms"]],
  ["/bin/bash -lc 'cat /srv/agent/.codex/skills/.system/imagegen/SKILL.md'", ["imagegen"]],
  ["cd work && cat ~/.bb/skills/playback/SKILL.md 2>/dev/null", ["playback"]],
  ["sed -n '1,220p' ~/.agents/skills/spec/SKILL.md", ["spec"]],
])("counts a skill printed in full: %s", (command, names) => {
  expect(skillsInCommand(command)).toEqual(names);
  expect(item({ type: "commandExecution", command, exitCode: 0 })).toEqual(names);
  expect(item({ type: "commandExecution", command, exitCode: 1 })).toEqual([]);
});

it.each([
  "cat ~/.bb/skills/playback/SKILL.md | wc -c",
  "grep -n exam ~/.bb/skills/playback/SKILL.md",
  "sed -n 1,30p ~/.bb/skills/playback/SKILL.md",
  "sed -i 's/a/b/' ~/.bb/skills/playback/SKILL.md",
  "cat draft.md > ~/.bb/skills/playback/SKILL.md",
  "cat skills/organize-skills/SKILL.md",
  "cat /work/plugins/organizer/skills/organize-skills/SKILL.md",
  "ls ~/.bb/skills; cat README.md",
])("doesn't count a skill that is searched, edited or being written: %s", (command) => {
  expect(skillsInCommand(command)).toEqual([]);
});

it("groups skills by day, and joins one that is loaded again right after itself", () => {
  const at = new Date(2026, 5, 2, 10).getTime();
  const load = (seq: number, name: string, later = 0) => ({ seq, name, at: at + later });
  const days = daysOf([load(1, "spec"), load(2, "spec", 60_000), load(3, "comms"), load(4, "spec"), load(5, "spec", 86_400_000)]);
  expect(days.map(({ rows }) => rows.map(({ name, times }) => name + " " + times))).toEqual([["spec 2", "comms 1", "spec 1"], ["spec 1"]]);
  expect(days[0]!.rows[0]!.at).toBe(at);
});

it("names days", () => {
  const now = new Date(2026, 0, 1, 9).getTime();
  expect(dayLabel(now, now)).toBe("Today");
  expect(dayLabel(new Date(2025, 11, 31, 23).getTime(), now)).toBe("Yesterday");
  expect(dayLabel(new Date(2025, 11, 8).getTime(), now)).toContain("2025");
});
