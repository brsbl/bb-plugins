---
name: write-skills
description: Use before you write, edit, move or share a skill. How to choose between Core, Discipline and Project, and what a good skill at each level holds and leaves out. Covers the skills_organizer tool. For frontmatter, extra files and testing, also use skill-creator.
---

# Write skills

Who uses a skill decides where it goes and how to write it.

| | Core | Discipline | Project |
| --- | --- | --- | --- |
| **Who uses it** | Every project | Projects that share a kind of work | One project |
| **What it holds** | How the user always works | How to do that kind of work well | How this project does it |
| **What it can name** | Nothing from any one project | The terms of the craft | This project's real files, commands and decisions |
| **How to test it** | In two projects that are nothing alike | In two projects that use it | On the project's next real task |

## Before you write

1. Call `skills_organizer` with `action: "list"`. If a skill already does the
   job, improve that one.
2. Choose the category. Ask what it's about, not where the user said it:

   | It's about | Category |
   | --- | --- |
   | How the user likes to work with agents: how you talk, show, ask or plan | Core, even if they said it in one project |
   | A way of making something that a second project now uses or wants | Discipline, even if every example comes from one project |
   | What this project's own work must be like | The project |

   - Go by who uses it, not by topic. A map skill that one game uses belongs to
     that game.
   - If it still isn't clear, choose the project. A skill can move up later.
   - Use a category that exists. Add a group to a project only when several
     skills clearly belong together.
   - Ask the user before you add a discipline, or add or change anything in Core.
3. To edit a skill, read all of it first, and change it as a whole. A line added
   at the end for each new request is how a skill gets long and contradicts
   itself.

## Core

Every agent can load it, in any project, so a weak line costs the most here.

- Hold what the user wants everywhere: how to talk to them, plan, design, debug.
- Give each rule its reason, so an agent can apply it to work you didn't think of.
- Leave out project names, paths and values. Leave out craft that only some
  projects need: that is a discipline.
- Make it the shortest of the three. Cut whatever a capable agent does anyway.

> **Yes:** Show a picture before you explain, because the user decides faster
> from it.
> **No:** Show the map at 390 px before you explain.

## Discipline

It teaches a craft to a project it has never seen.

- Hold the method: the steps, the standard to reach, and the mistakes people make.
- Begin with what it needs from the project, such as the audience, the screen size
  or the style, and where to look for it. If it isn't there, ask.
- Write standards that can be checked: "readable at 320 px wide", not "readable".
- Write for the next project, not the request in front of you. If the user asked
  about birds, write "the subject".
- Take examples from two projects or more. One example becomes the style.
- When a project does something its own way, write that in the project's skill, not
  as an exception here.

> **Yes:** Draw at the size it will be seen, then check it at that size on the
> project's own background.
> **No:** Draw at 24 px on the green board.

## Project

It holds what nobody could know from outside the project.

- Name the real files, commands and tools. Use paths that will still be there in a
  year, never a thread's own folder.
- Point to the discipline skill for the craft, and say only what is different here.
- Put how the work is done in the skill. Put status, plans and open questions in
  the project's notes, because they change.
- When the user corrects the work, rewrite the rule that would have prevented it.
  Don't log the feedback, its date or its number.
- If it has more than one job, split it.

> **Yes:** Run `npm run check:labels` before you show a map. Labels under 11 px
> fail, because players use phones.
> **No:** F41, 3 March: labels were too small again.

## Moving up

| Move | What changes in the text |
| --- | --- |
| Project to Discipline, when a second project needs it | Take out names, paths and values, and turn them into what the skill needs from a project. Keep them in a short project skill. Then `use` it in both projects. |
| Discipline to Core, when every project needs it | Take out the craft, and keep the way of working. |

A skill that only changes category still reads like its old level. When you're asked
only to move it, move it, then suggest the rewrite and make it only if the user agrees.

## After you write

1. For Core and Discipline, read it as an agent in some other project would. Take out
   every word that only makes sense in this one.
2. `place` the skill. If you don't, bb files it in the closest category, which can
   be wrong.
3. Test it as the table says, in a new thread that hasn't seen this one.
4. Tell the user its category, what it does in one sentence, and what you didn't
   test.
