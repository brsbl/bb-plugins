# Skills Organizer

Sort your bb skills into folders that you and your agents share. Each skill is in one
folder, and the folder says where it's used.

![Skills Organizer, with Core, Specialty and Project side by side](docs/screenshot.png)

| Level | Who uses the skills in it |
| --- | --- |
| **Core** | Every project |
| **Specialty** | The projects that share a kind of work, such as code or games |
| **Project** | One thing you're making, which can cover several bb projects or none. It can have groups inside it |

## Install

```bash
bb plugin install git:https://github.com/brsbl/bb-plugins.git@plugin/skills-organizer --yes
```

Both this plugin and bb's own Skills plugin can stay on. To use only this one, let
it give agents their skills first, or they get none. You then lose bb's **Browse
skills** page and links to its Skills page:

```bash
bb plugin use agent-skills skills-organizer
bb plugin disable bb--skills
```

To go back:

```bash
bb plugin enable bb--skills
bb plugin use agent-skills default
```

## Start

Every bb skill you have is there from the start. The ones in a project's code are already
in that project, and the rest are in one folder, **General**.

To sort them, choose **+**, then **Organize with an agent**. It reads your skills, plans
folders that fit your work, and shows you the plan before it changes anything. Core,
Specialty and Project stay as they are, and every folder inside them is yours to name.

## Use

- **Open a project** to see everything it uses: all of Core, its specialties and
  its own skills. On a phone, each level is a tab.
- **Go in and out:** choose any name to go in. The path at the top leads back out.
- **Read a skill:** it opens beside the list on a computer, and fills the page on a
  phone.
- **Long lists:** Core, Specialty and Project stay on the screen together. A long one
  scrolls on its own, and fades out where there is more.
- **Move a skill:** drag it to another folder, or hold it on a phone. **•••**, then
  **Move**, does the same.
- **Rename a folder:** open it, then choose **•••**, then **Rename**. It keeps its skills
  and its color.
- **Share a specialty skill:** drop it on a project, or choose **Share with
  projects**. It stays in its specialty.
- **Connect bb projects:** a project can have none, one or several. New ones
  connect by name.
- **New** and **Edit** start a thread, so an agent writes the skill with you.

![A project on a phone, with a tab for each level](docs/phone.png)

The library lists the skills in bb's own skills folder, and the ones kept in the
code of your bb projects on the machine that bb's server runs on. When a project's
code has a skill with the same name as one of your own, only yours is listed.
Moving a skill only changes its folder here. Its files stay where they are.

## Agents

- Each thread is told which skills its project uses. The project comes from the
  thread's title, then its bb project, then the thread that started it. Agents can
  still use every other skill.
- The `skills_organizer` tool lists the library and changes its folders, which it calls categories.
- The `organize-skills` skill sorts your skills into folders, for the first time or again.
- The `write-skills` skill says how to choose a folder, and how to write a good
  skill for each level.
- A skill that nobody placed goes to the closest folder, and you can move it.

## Develop

Run the focused package check from the repository root:

```bash
npm run check --workspace=bb-plugin-skills-organizer
```
