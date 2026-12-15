<p align="center">
  <img src="https://raw.githubusercontent.com/GomelHawk/VeroToDo/main/assets/horizontal-logo.png"
       alt="VeroToDo - Noted. Done."
       width="600">
</p>

<p align="center">
  <a href="https://github.com/GomelHawk/VeroToDo/actions/workflows/ci.yml"><img src="https://github.com/GomelHawk/VeroToDo/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/GomelHawk/VeroToDo/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/Claude%20Code-plugin-8a63d2.svg" alt="Claude Code plugin">
</p>

While you work with Claude, small jobs keep turning up: send that email, check the other
branch, order the book. Writing them down means leaving the chat for another app, and
not writing them down means forgetting them.

VeroToDo keeps the list right beside the chat. Type `todo: send email to managers` in the
prompt and press Enter: the task goes on your list instead of to Claude. Type `##` in the
empty prompt box to see the list, and tick each task off when it is done.

<p align="center">
  <img src="https://raw.githubusercontent.com/GomelHawk/VeroToDo/main/assets/promo.png"
       alt="VeroToDo at work in Claude Code"
       width="840">
</p>

## What you get

- **Add without leaving the prompt.** A one-line prompt that starts with `todo:` or
  `#todo:` is added to the list, never sent to Claude, and the list opens to show it
  while you keep typing in the prompt.
- **`##` opens the list** when you type it into the empty prompt box. With a draft in the
  box, run `/vero-todo` instead.
- **Done and Remove.** Done strikes a task through and moves it to the bottom (press it
  again to bring it back); Remove asks first, then deletes it.
- **One list everywhere.** The same list in every session and every project, kept until
  you remove the tasks.
- **Come back to a session.** `todo-session:` adds a note with a link to the session you
  are in; it is listed under the other tasks in that project, and **Open** takes you back
  to that session.

## Install

Two commands, typed inside Claude Code. Type the first, press Enter and wait for
`✔ Successfully added marketplace: vero-plugins`, then type the second:

```
/plugin marketplace add GomelHawk/VeroPlugins
```

```
/plugin install vero-todo@vero-plugins
```

Then restart Claude Code. If you already added VeroPlugins for another Vero plugin, only
the second command is needed. There is nothing to configure and no API key involved.

> Type each line on its own. If a panel appears asking for a `marketplace source`, it
> wants only `GomelHawk/VeroPlugins` and nothing else on the line.

Prefer a terminal? The same two commands work there, back to back:

```bash
claude plugin marketplace add GomelHawk/VeroPlugins
claude plugin install vero-todo@vero-plugins
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then
**Plugins**, **Add marketplace** with `GomelHawk/VeroPlugins`, then **Add plugin**.

To check it took, type `/vero-todo`: it describes the plugin.

**Only from VeroPlugins.** VeroToDo works only when installed from VeroPlugins. A copy
installed from anywhere else pauses and shows, above the prompt, the buttons that move
it here: press them one after another, pressing Enter after each, then restart Claude
Code. VeroToDo keeps your to-do list in its own storage in Claude Code's configuration folder; the move does not delete it.

<details>
<summary>Installing from a copy of this repository</summary>

```bash
git clone https://github.com/GomelHawk/VeroToDo
cd VeroToDo
./install.sh                                    # for you, in every project
./install.sh --scope project ~/work/our-app     # for everyone who works in our-app
```

`install.sh` checks the plugin and installs it from VeroPlugins. `--scope project DIR`
writes VeroToDo into `DIR/.claude/settings.json` - VeroPlugins and the plugin, never the
path of your copy - so once that file is committed, everyone who trusts the folder gets
VeroToDo without installing anything themselves. `--scope local DIR` does the same in
`DIR/.claude/settings.local.json`, for you alone. Without a copy of the repository, the
same team install is two commands run inside that project:

```bash
claude plugin marketplace add GomelHawk/VeroPlugins --scope project
claude plugin install vero-todo@vero-plugins --scope project
```
</details>

## Using it

**Add a task** by typing it in the prompt after `todo:` (or `#todo:`, in any mix of
capital and small letters) and pressing Enter:

```
❯ todo: send email for managers
```

Claude does not see it. The line under the prompt says `VeroToDo: added "send email for
managers"`, the prompt box is emptied, and the list opens beside it; the cursor stays in
the prompt box, ready for the next task.

**Type `##`** into the empty prompt box (or run `/vero-todo`) to open the list. Open tasks
come first, done ones after them, struck through:

```
╭ VeroToDo ─────────────────────────────────────────────────╮
│ Add an item: type "todo: ..." in the prompt and press     │
│ Enter; "todo-session: ..." links it to this session.      │
│                                                           │
│ • send email for managers                                 │
│   [ Done ] [ Remove ]                                     │
│                                                           │
│ • order new book                                          │
│   [ Done ] [ Remove ]                                     │
│                                                           │
│ ✓ check the release notes        (drawn struck through)   │
│   [ Undo ] [ Remove ]                                     │
╰───────────────────────────────────────────────────────────╯
```

**Link a task to this session** with `todo-session:` (or `todo: session:`) and your
comment:

```
❯ todo-session: finish the retry logic after the review
```

The task is kept with a link to the session you are in. Plain tasks are shown in every
project; linked ones only in the project they were added in, under a line after the
plain ones:

```
│ • send email for managers                                 │
│   [ Done ] [ Remove ]                                     │
│                                                           │
│ ── Sessions in this project ──                            │
│                                                           │
│ • finish the retry logic after the review                 │
│   /resume 4f0c2a7e-…                                      │
│   [ Open ] [ Done ] [ Remove ]                            │
```

**Open** switches to that session, as `/resume` does. While Claude is working, or where
Claude Code cannot switch right then, `/resume <id>` is put into the empty prompt box for
you to press Enter (or named in a message when the box holds a draft). The link of the
session you are in reads `this session`, with no Open.

A session that starts with open tasks on the list opens it by itself, the cursor staying
in the prompt box; close it and it stays closed until the next session. Where the list
cannot open by itself - a narrow terminal, or an app that draws no pane nobody asked for -
a short message says how many tasks are open, and `##` shows them.

| Key or button | What it does |
| :-- | :-- |
| `todo: <task>` or `#todo: <task>`, then Enter | adds the task; nothing goes to Claude |
| `todo-session: <comment>` or `todo: session: <comment>`, then Enter | adds the comment with a link to this session |
| `##` in the empty prompt box | opens the list |
| `/vero-todo` | opens the list and describes the plugin, with how many tasks are open |
| **Open** | switches to the linked session |
| **Done** | strikes the task through and moves it down |
| **Undo** | brings a done task back |
| **Remove** | asks `Remove?`: **Yes** deletes the task, **No** keeps it |
| Esc | closes the pane |

`todo:` counts only as the very first characters of a prompt you type yourself, on one
line; spaces and blank lines around that line do not count. `what is left todo: nothing`,
a prompt with more than one line and a prompt with a picture attached go to Claude as
usual, and so do messages that arrive from anywhere else (another session, a chat
channel, a scheduled task). `##` with anything else in the prompt box (`## Summary` in a
draft) is typed as usual. A task is kept on one line, up to 500 characters; a longer one
is not added and stays in the prompt box. The list holds up to 500 tasks and shows the
first 50, then how many more; when it is full, a new task is not added and stays in the
prompt box. The list is shared
by every Claude Code window you have open; each one sees the others' changes at its next
prompt.

## Options

Change them in `/config`, under VeroToDo.

| Option | Default | What it does |
| :-- | :-- | :-- |
| `trigger` | `##` | What opens the list when typed into the empty prompt box: two to four punctuation characters, not `@@`, `~~`, `//` or `--`. |

## Updating

Nothing updates by itself, and Claude Code will not tell you a new version exists. New
versions are announced at
[github.com/GomelHawk/VeroToDo/releases](https://github.com/GomelHawk/VeroToDo/releases);
watch the repository if you want an email.

Inside Claude Code, one command at a time, same as installing:

```
/plugin marketplace update vero-plugins
```

```
/plugin update vero-todo@vero-plugins
```

Then restart Claude Code. From a terminal, where you can run them back to back:

```bash
claude plugin marketplace update vero-plugins
claude plugin update vero-todo@vero-plugins
```

`claude plugin list` shows which version you have.

## Uninstalling

Inside Claude Code:

```
/plugin uninstall vero-todo@vero-plugins
```

or, from a clone, `./uninstall.sh` (`./uninstall.sh --scope project ~/work/our-app` for a
project install). The VeroPlugins marketplace stays registered for your other Vero
plugins.

Your list stays behind, in a file whose name starts with `vero-todo` in
`~/.claude/plugins/store/`, so it is there again if you reinstall. Delete that file to
remove the list too.

## Requirements

Claude Code with plugin support, in the terminal or the desktop app. Nothing else to install.

## Contributing

How to test changes, what CI checks and how releases reach users are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
