# Skills Organizer

One library of your skills that you and agents share. Every skill has one
category, and the category says which projects use it.

| Level | Who uses the skills in it |
| --- | --- |
| **Core** | Every project |
| **Discipline** | The projects that share a kind of work, such as code or games |
| **Project** | One project, which can have groups inside it |

Open a project to see everything it uses: all of Core, its disciplines and its
own skills.

## Use

- **Move a skill:** drag it to a category, or hold it on a phone. **•••**, then
  **Move**, does the same.
- **Share a discipline skill:** drop it on a project.
- **Read a skill:** open it to see its text, its files and when it was created
  and updated.
- **New** and **Edit** start a thread, so an agent writes the skill with you.

The library lists the skills in bb's own skills folder, and the ones kept in the
code of your bb projects. Moving a skill only changes its category. Its files stay
where they are.

## Agents

- Each thread is told which skills its project uses. The project comes from the
  thread's title, then its bb project, then the thread that started it. Agents can
  still use every other skill.
- The `skills_organizer` tool lists the library and changes categories. The
  `write-skills` skill says how to choose one, and how to write a good skill at each level.
- A skill that nobody placed goes to the closest category, never to a pile to sort
  later.

## Replace bb's Skills plugin

This plugin can take the place of bb's own Skills plugin, which also gives agents
their skills. Choose this one for that job first, or agents get none:

```sh
bb plugin use agent-skills skills-organizer
bb plugin disable bb--skills
```

To go back:

```sh
bb plugin enable bb--skills
bb plugin use agent-skills default
```

## Develop

```sh
npm install
npm run check   # typecheck, build, test
bb plugin install "path:$PWD" --yes
```
