# Skills Used

See which skills were loaded in a bb thread, in order and with the time, so you can check that a process was followed.

![The skills loaded in a thread, in order, in the card beside the conversation](docs/screenshot.png)

## Install

```bash
bb plugin install git:https://github.com/brsbl/bb-plugins.git@plugin/used-skills --yes
```

Needs bb 0.52.1 or later.

## Use

The timeline is in the thread's Info tab, and in the thread context card at the upper right of a wide window.

- **From any agent:** skills that Claude Code, Codex and bb's own agent load, and the ones you start with a slash command.
- **See the context:** select a skill to go to the last message before it was loaded.
- **Repeats:** a skill loaded again right after itself is one row, with how many times.
- **Each thread has its own:** a skill loaded in a child thread is in that thread's timeline.

A skill in the timeline was loaded. It doesn't show that the agent followed every step in it. If it can't tell that a skill was loaded, the skill isn't listed: for example, when Claude Code or bb's own agent opens a skill's file instead of loading the skill, or when Codex prints only part of one.

## Develop

From the monorepo root:

```bash
npm ci
npm run check --workspace=bb-plugin-used-skills
bb plugin install "path:$PWD/plugins/used-skills" --yes
```
