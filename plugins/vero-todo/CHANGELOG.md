# Changelog

## 1.1.0 - 2026-12-15

### New

- **Come back to a session.** A one-line prompt that starts with `todo-session:` or
  `todo: session:` adds your comment to the list with a link to the session you are in.
  Linked tasks are listed under the plain ones, after a line, and only in the project
  they were added in. **Open** switches back to that session, as `/resume` does; while
  Claude Code cannot switch, `/resume <id>` is put into the prompt box for you to press
  Enter.

## 1.0.2 - 2026-12-10

### Fixed

- **The list after `/clear` and `/resume`.** An open list no longer goes blank with
  "Nothing to do." after you clear the conversation or resume another one: it shows
  your tasks again straight away.

## 1.0.1 - 2026-12-03

### Fixed

- **The list at the start of a session, in the desktop app.** When the list cannot be
  drawn the moment a session starts, VeroToDo tries again a moment later and when the app's
  window joins the session. Where it still cannot open by itself, one short message says
  how many tasks are open and that `##` shows them.

## 1.0.0 - 2026-12-02

### New

- A one-line prompt that starts with `todo:` or `#todo:`, in any case, adds the task to
  your to-do list instead of going to Claude, and the list opens while you keep typing.
  Prompts from anywhere but your own prompt box, and prompts with a picture attached, go
  to Claude as usual.
- Type `##` into the empty prompt box, or run `/vero-todo`, to open the list: open tasks
  first, each with **Done** (struck through, press again to undo) and **Remove** (asks
  first).
- A session that starts with open tasks opens the list by itself, without taking the
  cursor from the prompt box; closed, it stays closed until the next session.
- Up to 500 tasks of up to 500 characters each; the list shows the first 50, then how
  many more.
- One list for every session and project, kept until you remove the tasks.
- The `trigger` option sets what opens the list.
- Installs from [VeroPlugins](https://github.com/GomelHawk/VeroPlugins), the one
  marketplace for every Vero plugin. A copy installed from anywhere else pauses and shows,
  above the prompt, the buttons that move it there.
