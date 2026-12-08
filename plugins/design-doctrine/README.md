# Design Doctrine

Design Doctrine keeps the lessons that recur in design reviews from getting lost in old threads. It gives agents a set of rules they can search and apply while they design, build, or critique.

![Design Doctrine rule library in bb's sidebar](docs/screenshot.png)

## Install

```bash
bb plugin install git:https://github.com/brsbl/bb-plugins.git@plugin/design-doctrine --yes
```

## Use

Open **Design Doctrine** from the bb sidebar when you want to browse the rules. Agents receive a small set of candidates inferred from the thread title and can use the native Doctrine search tool for the exact task. The same ranked search is available directly:

```bash
bb doctrine search "<task and surface>"
bb doctrine show ddr_001
```

Switch the panel to **Activity** to watch the archive harvest learn: every rule proposed from a processed thread, whether it was added, is waiting to publish, or was rejected, and the reviewer's note. Cancel a rule that is still waiting to publish and it is removed from the open rule pull request, which closes once it has no rules left; a published rule is retired instead. The same feed and action are available from the CLI, where `activity --json` lists proposal IDs:

```bash
bb doctrine harvest activity [--limit N] [--json]
bb doctrine harvest cancel --proposal <id> [--json]
```

The bundled `design-doctrine` skill validates each candidate against its applicability and exceptions before use. The doctrine adds personal design judgment; it does not replace product requirements, accessibility guidance, or platform conventions.

Maintenance needs no setup for correctness. When the plugin is installed from a checkout of this repository it keeps its own corpus checkout under bb's plugin data directory and reconciles a missed update on the next stale read with a lightweight remote-ref probe. An optional signature-verified GitHub push webhook at `/api/v1/plugins/design-doctrine/http/github` makes merged rule changes live within seconds; its shared secret is stored in the secret `githubWebhookSecret` setting. An install from the marketplace reads the rules it shipped with. Set `doctrinePath` only to read rules from somewhere else:

```bash
bb plugin config design-doctrine set doctrinePath /path/to/plugins/design-doctrine
```

## How it was built

The library grew out of feedback I kept giving in bb threads: direct requests, corrections, approvals, and rejections. The plugin queues visible user threads when they become idle, then its weekly maintenance pass reads only the unseen part of each episode through bb's timeline API. Agent output is not evidence by itself, and a pattern repeated across threads matters more than a one-off preference.

Harvested rules publish through pull requests. Enable **Auto-merge reviewed rules** to also merge directly recorded rules after review and required checks on the protected default branch.

Rules are plain Markdown files under `rules/<domain>/`, so their reasoning and revisions remain easy to inspect in Git. [`governance.md`](governance.md) explains what qualifies as evidence and when it should become a rule. A few cited external standards, such as the WCAG 2.2 AA floor, live separately under `rules/<domain>/external/` and are never counted as learned preferences; [`evals/scenarios.md`](evals/scenarios.md) holds held-out tasks for checking the doctrine after it changes.

## Develop

From the monorepo root:

```bash
npm ci
npm run check --workspace=bb-plugin-design-doctrine
bb plugin install "path:$PWD/plugins/design-doctrine" --yes
```
