---
name: organize-skills
description: Use when the user asks to organize, sort, group or tidy their skills, to set up Skills Organizer for the first time, or to change what its folders are. Sorts the skills they have into folders of their own under Core, Discipline and Project, with the skills_organizer tool.
---

# Organize skills

Sort the user's skills into folders that fit their work. Only the folders change:
skill files are never moved, edited or deleted.

Core, Discipline and Project are fixed. Every folder inside them, which the tool
calls a category, is the user's to name.

| Level | Who uses the skills in it | Folders might be |
| --- | --- | --- |
| **Core** | Every project | Writing, Planning |
| **Discipline** | Projects that share a kind of work | Code, Research, Teaching |
| **Project** | One project | Website, Thesis |

## 1. See what is there

1. Call `skills_organizer` with `action: "list"`. Keep the answer: it is how you
   put things back.
2. List each folder that has skills, to get their descriptions. Read a skill's
   file only when its description doesn't say who would use it.
3. Run `bb project list` for the user's projects.

## 2. Plan the folders

- Sort by who uses a skill, not by its topic. A map skill that only one game uses
  belongs to that game.
- Put a skill in Core only if a project of any kind would want it. Every agent is
  told about every Core skill, so a crowded Core helps nobody.
- A Project folder is one real project: a bb project, or something the user is
  making that their skills name. Use the bb project's own name. A kind of work,
  such as Research, is a Discipline, even if only one project does it today.
- Give a project a folder when it has skills of its own. A bb project without any
  doesn't need one.
- Use the user's own words for names, in one to three words. Avoid "General",
  "Misc" and "Other", which say nothing about what is inside.
- Make few folders. Two skills that belong together are enough for one. A single
  skill joins the closest folder, unless it is a project's own.
- Keep the folders the user already made. Change one only if they asked, or if it
  clearly holds the wrong things, and say why.
- For each Discipline skill, note which projects use it. Agents in the other
  projects aren't told about it.

## 3. Show the plan, then wait

Show the whole plan in this shape, with every skill in it once:

> **Core**
> - Writing: plain-writing, meeting-notes
>
> **Discipline**
> - Research: interview-guide, statistics-basics. Used by Thesis.
>
> **Project**
> - Thesis: thesis-citations, thesis-figures
>
> **Not sure:** meeting-notes could be Research. I put it in Core because every
> project has meetings.

For folders they already had, say which are renamed or gone.

Ask one question: whether to go ahead or change something. Don't change anything
until the user agrees.

## 4. Make the changes

In this order, so that every skill has a folder all along:

1. `rename_category` for a folder that only needs a better name. It keeps its
   skills.
2. `add_category` for each new one, such as `Discipline/Research`.
3. `place` the skills, all of a folder's in one call.
4. `use` for the projects that use each discipline skill.
5. `connect_bb_project` when a project's folder and its bb project have different
   names. The same name connects by itself.
6. `remove_category` for the folders that are now empty and that the plan drops.

If a call fails, read what it says and fix that one. Don't start again.

## 5. Check and report

List the library again and compare it with the plan. Then tell the user, briefly:

- what the folders are now, and anything that differs from the plan
- that they can drag a skill to another folder, and rename a folder from its **•••**
  menu
- that you can put everything back as it was
