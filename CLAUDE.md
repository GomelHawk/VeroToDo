# VeroToDo - working notes

Context for continuing work on this repository. The current version is whatever
`plugins/vero-todo/.claude-plugin/plugin.json` says; no other file states one. The
plugin's name is always written **VeroToDo** (display) or `vero-todo` (key); the slogan
is *Noted. Done.*

## Working rules

- **A question gets an answer, nothing else.** When the owner asks for information -
  "how does X work", "what about Y", "why is Z" - reply with the information and change
  no files. Do not edit, stage, create or delete anything as a side effect of answering.
- **Ask before changing anything that was not asked for.** If you spot something worth
  changing - wrong documentation, a bug, a stale reference, an obvious improvement - say
  what it is and why it should change, then wait for a yes. Noticing a problem while
  doing something else is a reason to report it, not a licence to fix it. Approval for
  one change never extends to the next thing you notice.
- **Never commit.** Do not run `git commit`, `git push`, `git tag`, `git rebase` or
  anything else that writes history - not even when the work is finished, the tree is
  clean and the change is obviously correct. Editing files and staging them is fine;
  creating a commit is the repo owner's call, always.
- **Finish with a really short commit description.** When an implementation is done, hand
  back a one-line commit message for the owner to use. One line, no body, no explanation
  wrapped around it.
- **Documentation describes the plugin as it is, not its history.** No "was decided",
  "replaced", "earlier design" or similar in any published file; a section that moves a
  user from an older release is the one exception.

## What this is

A Claude Code plugin - a **mod**: one TypeScript hooks module - that Keeps a short to-do list beside the chat: type todo: and a task to add it, tick it off when it is done.

A one-line prompt that starts with `todo:` or `#todo:`, typed and sent by the person,
becomes an item of their to-do list instead of going to Claude; `##` typed into an empty
prompt box (or `/vero-todo`) opens the list in a pane, open items first, each with
**Done** (struck through, again to undo) and **Remove** (asks first). One list for every
session and project, kept in the plugin's store. A prompt that starts with
`todo-session:` or `todo: session:` adds an item linked to the session it is sent in,
shown only in that session's project, with **Open** to switch back. Any other prompt passes untouched: only
the exact prefix as the very first characters of a one-line prompt makes an item, white
space around that line aside.

Repository `GomelHawk/VeroToDo`, plugin `vero-todo`, display name `VeroToDo`, command
`/vero-todo`, MIT. English only, by the owner's decision. Installed only from
[VeroPlugins](https://github.com/GomelHawk/VeroPlugins) (marketplace `vero-plugins`), the
one catalog for every Vero plugin; that repository's CLAUDE.md has the catalog rules and
the canonical source check, and its STANDARD.md the rules every Vero plugin follows.

## Repository layout

```
VeroToDo/                                      the plugin's repository (the catalog is VeroPlugins)
├── .gitattributes                          * text=auto eol=lf
├── .github/workflows/ci.yml                manifests + plugin test, shell lint, smoke, endings
├── .github/workflows/release.yml           a v* tag tells VeroPlugins' CI to re-check the entry
├── .github/dependabot.yml                  watches the CI actions; there are no deps
├── assets/                                 logo.png (1024×1024), horizontal-logo.png (1024×368)
├── tests/smoke.sh                          repo invariants: bash + grep + python3
├── install.sh / uninstall.sh               (--scope project|local DIR for a project)
├── CLAUDE.md                               this file
├── CONTRIBUTING.md                         testing, CI, publishing: for maintainers
├── README.md                               user-facing docs; byte-identical copy in the plugin
└── plugins/vero-todo/                         the plugin, name "vero-todo"
    ├── .claude-plugin/plugin.json          manifest: version, userConfig, "types" contract
    ├── hooks/hooks.json                    { "modules": ["./register.tsx"] }, nothing else
    ├── hooks/register.tsx                  the mod: the source check, /vero-todo, the band, your hooks
    ├── hooks/todos.ts                      the pure rules: trigger, the todo: prefix, cleaning, reading the store, order
    ├── hooks/source-check.ts               the shared source check: a byte-identical copy of VeroPlugins/shared/hooks/
    ├── types/index.d.ts                    $.state contract: PluginState['vero-todo']
    ├── tests/stopped.test.tsx              `claude plugin test`: stopped mode on both surfaces
    ├── tests/todos.test.ts                 the pure rules, as tables
    ├── tests/pane.test.tsx                 adding, the trigger, the list and its buttons, on both surfaces
    └── tests/source-check.test.ts          the source check's table: a copy of VeroPlugins/shared/tests/
```

## How it works

**Adding.** A `prompt.submit` hook, only for `e.origin.kind === 'composer'` (the
person's own Enter) with no `attachments`, not for a slash command or an `isMeta`
prompt; a prompt from a peer session, a channel, a schedule, a plugin, the SDK or the
Remote Control bridge passes untouched. `addOf()` trims the prompt first - a prompt typed
while a turn runs reaches the hook already trimmed by the engine, an idle one does not, so
both are read alike - then matches `todo:` or `#todo:` as the very first characters, any
case, of a prompt with no line break left, followed by a task; the task is flattened as
`cleaned()` does: control characters (C0, C1, DEL), line breaks and format characters
(`\p{Cf}`: bidi controls, zero-width space) become spaces, all but the zero-width joiner
U+200D, so joined emoji stay whole (variation selectors are no format characters and
stay); runs of spaces one, trimmed. A task over `MAX_TEXT` (500) characters
(`isTooLong()`) is not added, never cut. The task is added and the hook answers `{ drop }` with the line the person sees
under the prompt; the engine hands a dropped prompt back to the box as it was typed, a
collapsed paste as its placeholder (`[Pasted text #1]`), while `e.text` holds the pasted
text. So 50 ms later `emptyBox()` reads the box and, only while `isSentBox()` finds it
still holding the prompt sent (each placeholder standing for at least one character of
it, white space at either end aside), empties it with `$.prompt.fill`, toasting when it
could not (a prompt dropped mid-turn is handed back ahead of what was typed since, so
that box is left alone); then the pane opens without `focus`, so the keys stay in the
prompt box. A task that is not added - too long, the store failed, or the list holds
`MAX_ITEMS` (500) - is a toast and a `{ drop }` with the reason: the prompt stays in the
box, sent nowhere.

**Linked items.** `sessionAddOf()` matches `todo-session:` or `todo: session:` (each also
with `#`, any case) and is checked before `addOf()`, which would take `todo: session: x`
as a plain task. The item is kept as `{ text, at, session: { id, root } }`: `$.session.id()`
(what `/resume` takes) and `$.session.root()` (the project root). `sessionOf()` takes only
an id of `[A-Za-z0-9_-]` (it goes into a `/resume` command) and a non-empty root; an item
whose `session` is no link is unreadable, never drawn as a plain one. A session that
cannot be read is a toast and a `{ drop }`, as a failed add. Each read of the list reads
the root and id too: `shownOf(list, unreadable, root, current)` leaves out the items of
another project, draws the plain items first and the linked ones after a dim line
(`── Sessions in this project ──`), each part open first, and counts `open`/`done` over the
items drawn. A linked item shows `/resume <id>` (or `this session`) under its text and an
**Open** button (`vero-todo-open-<id>`) unless it is the current session: Open calls
`$.session.load({ id })`; a `{ skip }` is a toast with the reason; a rejection (a turn
runs, a dialog, not the terminal) puts `/resume <id>` into an empty prompt box with a
toast to press Enter, or names it in a toast when the box holds a draft. The engine does
not raise the plugin's own `session.load` hook for its own `$.session.load` (the debug
log says `session.load skipped: re-entry`), so Open runs `afterSwitch()` - what that hook
does after a /resume or /clear - itself: the source carried over, the list read again.
The test kit cannot resume a session, so a successful switch is checked live only.

**The trigger.** A `prompt.edit` hook: the last character of the `trigger` option
(default `##`) typed into a box holding exactly the rest of it; `trigger()` answers an
empty box and the pane opens 50 ms later with the keys. With anything else in the box the
trigger is typed as usual (`## Heading`, `a##`); with a draft, `/vero-todo` opens the
list. The whole trigger arriving as one edit is typed as usual too: the engine gives a
paste, a keybinding's newline and a burst of keys the same shape (no `e.key`), and a
pasted `##` must stay text. `triggerOf()` takes two to four ASCII punctuation characters
holding none of `@@` (VeroInserto), `~~` (VeroTorno), `//` and `--`; anything else is
`##`.

**The list.** In `$.store`, one key per item, `t:<id>` (`crypto.randomUUID()`), holding
`{ text, at }`, and one key per done item, `d:<id>` (`true`): an item is done while its
`d:` key exists. An item still holding `isDone: true` in its own value reads as done and
is written once without it on its next Done or Undo. `readStore()` lists the keys with
`$.store.keys()` and reads the newest `MAX_READ` (600: the cap and a margin) `t:` keys
with `$.store.get` (the store has no bulk read); `itemOf()` cuts a stored text to four
times `MAX_TEXT` before anything else touches it. The engine reads the store's file
afresh on every call and keeps no copy of it; a `set` or `delete` takes a lock file,
reads the file, changes its one key and writes it back, and a `set` writes its key
whether it exists or not. So an add writes only its new key; Done and Undo read the
item's key and, while it is there, write or delete only its `d:` key; Remove deletes the
`t:` key, then the `d:` key. No interleaving with another window brings a removed item
back: the worst is a `d:` key whose `t:` key is gone (a Remove landing between a Done's
read and write), which is never drawn and is deleted, alone, by the next read
(`straysOf()`, at most 10 a read). Done against Undo in two windows ends as the later
write. The one exception is the first change of an item still holding `isDone: true`:
that write of its `t:` key can bring it back once if another window removes it in
between (the plugin API has no compare-and-set). Any key starting with neither `t:` nor
`d:` is never read or written. `listOf()` leaves out a value that is not an item (it
stays in the store; the pane counts such entries among the keys read in one dim line,
`Left out: N stored entries VeroToDo cannot read.`) and gives every drawn item a unique id of
`[A-Za-z0-9-]`, keeping its store key. The `todos` atom (`TodoList`) is what the pane
draws, with no store call: `shownOf()` - open items first, then done ones, each in the
order added, at most `MAX_DRAWN` (50), each text `cleaned()` - then "and N more". It is
read again (`load()`) at each main `turn.start` (unawaited, after the event is passed on,
failures quiet), when the pane opens, after every change, and unawaited after an add;
one read runs at a time, one more waits for it and every further ask joins that one. An
add answers after one `keys` and one `set` while the list holds fewer than `MAX_ITEMS`
keys; at that many it reads the list first and counts only the items that read. Each
read is one `keys` and one `get` per item key read, so at 500 items a main turn costs
501 calls, an add 2 (then 501 unawaited), Done 2 and Remove 2 (then 501 each).
**Remove** asks first (`view.asking`, the item's store key): its buttons become
`Remove? [ Yes ] [ No ]`, one item at a time; Done, a reopen, closing the pane
(`ui.close`), a main turn (a subagent's leaves it) and `/clear` forget the question.
`/clear` leaves the list alone. `$.state` is the session's, so after a `/clear` or
`/resume` `session.load` carries `view.source`, `view.legacy` and `view.isStartDone` over
and reads the list again from the store; an open pane keeps showing it. Every key the pane draws starts with `vero-todo-`. A
pane drawing that fails is one dim line, `VeroToDo could not read the list.`

**A pane not drawn at start.** `$.ui.open` at `session.start` may answer `isPlaced:
false`: no surface is attached yet (the desktop app's page joins after the session starts),
the surface places no unasked pane, or the terminal is narrower than the unasked floor.
`openAtStart()` tries the open once more after `START_RETRY_MS` (1.5 s), and
`session.attach` runs it again when a surface joins while the start's open is still owed
(`isStartSettled`, a module flag set at `session.start`; a session started with nobody at
the prompt is opened for the first surface that attaches). Still undrawn after the retry:
one toast, `VeroToDo: N open tasks - type ## to see them (the list did not open by
itself: <reason>)`, the reason the engine's own, cut to one line of 60 characters.

**At start.** `session.start`, in an `isInteractive` session of a copy that is not
stopped, answers `next(e)` first and then, unawaited, `openAtStart()` reads the store:
with at least one open item the pane opens as after an add, without `focus`; an empty
list, done items only or a failed read open nothing and toast nothing. `session.start`
fires once per process and again on an enable, a worker respawn, a reload or an option
changed in `/config`, never on `/clear` or a resume; `view.isStartDone` (in `$.state`,
which outlives a reload, unlike a module variable, and `session.load` carries over) makes the open at start
run once in the process, so a later `session.start` opens nothing. Nothing else opens
it unasked: a pane the person closes stays closed until the next session, and `/clear`
opens nothing. A pane a plugin opens unasked is seated only from 144
terminal columns (110 for an id the person opened before and has not closed by hand), and
below that waits undrawn (`isPlaced: false`) until the person opens it or the terminal
widens, so the result of that `$.ui.open` is not read.

**The store's file.** `~/.claude/plugins/store/`, one JSON file per plugin whose name
starts with `vero-todo`; it survives an uninstall, and `uninstall.sh` says so.

**The command.** `/vero-todo`, registered in `session.start`, answers `command.run` with
`{ text }`: the name, the slogan, what the plugin does, its state and its options' values.

**Source check.** VeroToDo works only when installed from VeroPlugins or loaded as a
development copy. `refreshSource()` runs first in `session.start` and again on
`turn.start` - every turn while stopped, at most every 10 s (`RECHECK_MS`,
`$.clock.now()`) while working: `sourceOf($.plugin.root)` reads the marketplace off the
root (`<config dir>/plugins/cache/<marketplace>/<plugin>/<version>`; no such segment means
`dev`), and a `home` copy then reads `$.settings.read({ source })` for `user`, `project`
and `local` and asks `legacyCopies()` whether an older copy of `vero-todo` is still enabled
under another marketplace; such a copy counts only when its install folder exists
(`$.fs.exists(cacheDirOf())`, a failed check counting as absent), so a settings line alone
never stops the plugin. `foreign`, or a legacy copy, means **stopped** (`view.source`,
`view.legacy`): every hook's first line is the engine's own behaviour; `session.start`
registers the command and shows one toast; `/vero-todo` answers `stoppedMarkdown()` /
`legacyMarkdown()`; and the `AbovePrompt` hook, otherwise `next(e)`, draws the stopped
row - `stoppedBand()` with a `MOVE_LABELS` button per `moveSteps()` command
(`vero-todo-move:1..4`), or `legacyBand()` with a `REMOVE_LABELS` button per
`removeSteps()` command (`vero-todo-move:remove-1..2`), then `RESTART_NOTE`, then what
`next(e)` drew beneath - with no ×. The old marketplace's removal is offered only for
one named `vero…` (`isVeroMarketplace()`): any other may hold plugins the person uses.
A button puts its command
(`moveSteps()` / `removeSteps()`) into the prompt box with `$.prompt.fill({ mode: 'replace' })` for the
person to press Enter on. A draft in the box (`$.prompt.read()`) is asked about first
(`view.confirmingFill`, `REPLACE_QUESTION`, `vero-todo-move:replace` / `vero-todo-move:cancel`);
a refused fill toasts `fillRefusedToast()`. All texts, keys and rules come from
`hooks/source-check.ts`, the byte-identical copy of VeroPlugins' canonical file; its table
is `tests/source-check.test.ts`. The test seam: a `dev` copy reads
`$.env.get('VERO_TEST_ROOT')` and, when set, takes its source from that path; only a dev
copy consults it, so no installed copy can opt out.

## Gotchas discovered the hard way

- **Never declare `hooks` in `plugin.json`.** `hooks/hooks.json` is auto-discovered;
  naming it in the manifest loads it twice and the plugin fails to load.
- **`hooks.json` names the module and nothing else.** `tests/smoke.sh` asserts the content.
- **Never add a top-level `bin/`.** claude.ai organization distribution rejects it.
- **`version` in `plugin.json` pins the plugin.** The catalog is VeroPlugins; never put
  `version` in its entry.
- **`name` is the user-visible key** in `enabledPlugins`. Renaming needs `renames` in
  VeroPlugins' catalog.
- **`$.plugin` has `name` and `root` only, no provenance.** `<name>@<marketplace>` exists
  on the `plugin.register` event, which a plugin cannot hook for itself; the path is the
  source check.
- **`$.settings.read({ source: 'user' | 'project' | 'local' })`** returns that one file's
  object, `enabledPlugins` included, with no permission prompt; a scope with no file is
  `{}`. In a test it is an op answered with `{ value }`.
- **`$.env.get` takes a string literal**; `claude plugin validate` lists the names read.
  `mock.env` answers it in a test from a fixed set; a test that changes the environment
  between turns answers `env.get` itself.
- **The command name must be a literal** in both `$.command.register` and the
  `command.run` matcher. Through a `const`, `claude plugin validate` lists the hook as a
  gate without `.catch` instead of "answers its own command".
- **Every hook but `session.start`, `turn.start` and `session.end` ends with a `.catch`.**
  A hook that throws is skipped; `claude plugin validate` flags `ui.close`, `tool.call`
  and a render that replaces the engine's drawing without one. The handler is `next(e)`
  on the engine's own events (there it answers what the hook's own `next` settled to and
  runs nothing twice), `{ text: TOAST.error }` for `/vero-todo`, one dim line for the plugin's own pane. A promise nobody
  awaits ends in a `.catch` too: a press goes through `pressed()`, and a toast built from
  a read that may have fallen back is never empty.
- **`/clear` fires `session.end` (`reason: 'clear'`) and no `session.start`.** The
  conversation goes on under a new session id with the same process, state and panes.
  `session.end` resets only what belongs to the conversation; what a later hook needs
  from `session.start` is kept there or worked out again when first needed; a pane left
  open keeps its content. Anything that must outlast the session goes in `$.store`.
- **A test answers every event the plugin's hooks call `next` on** - `ui.render`,
  `turn.start`, `session.end` - or the kit fails with "no implementation".
- **`$.fs` has no delete.** Anything written to disk stays.
- **The mod API is early access.** Re-run `claude plugin validate` and `claude plugin test`
  against each new Claude Code release before cutting one of ours.

## Testing

```bash
tests/smoke.sh                                   # repo invariants
claude plugin test ./plugins/vero-todo              # stopped mode, the source check's table, your tests

claude plugin validate ./plugins/vero-todo          # manifest, hooks module, state contract
claude plugin validate ./plugins/vero-todo --strict # for CI
```

Loading the plugin once with `--plugin-dir` makes the engine write its declarations into
`plugins/vero-todo/.claude-plugin/types/` (self-ignored) and a `tsconfig.json` beside
`plugin.json` (in `.gitignore`); after that, `npx -p typescript tsc -p plugins/vero-todo`
type-checks the module and the tests.

Live, in a scratch repository:

```bash
claude --plugin-dir /path/to/VeroToDo/plugins/vero-todo
```

`todo: first` and Enter: Claude does not answer, the line under the prompt says
`VeroToDo: added "first"`, the box is empty, the pane opens with the item and the cursor
stays in the prompt box. `##` in the empty box: the pane opens with the keys, the box
stays empty. Done strikes it through and moves it down, Undo brings it back, Remove asks
`Remove?` and Yes deletes it. `what is left todo: x` goes to Claude; `## Heading` and
`a##` type as usual. Open a second window, add an item there; the first window shows it
after its next prompt.

Add a case to the tests for anything you fix in the module, and to `smoke.sh` for
anything in the scripts.

## Cutting a release

**Trigger.** The owner says "update version", "bump the version", "prepare a release" or
anything equivalent. Run the whole procedure; do not start it unprompted, and do not skip
steps because the change looks small.

### 1. Collect every change since the last release

```bash
# tags are plain `v<version>`, e.g. v1.0.0. A pattern that matches nothing fails silently
# and rebuilds a changelog for work already shipped, so keep these two in step.
LAST="$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null)"
[ -n "$LAST" ] || LAST="$(git log -1 --format=%H \
    -S'"version"' -- plugins/vero-todo/.claude-plugin/plugin.json)"

git log --no-merges --format='%h %s' "$LAST..HEAD"
git diff --stat "$LAST..HEAD"
git diff "$LAST..HEAD" -- plugins/vero-todo
```

Read the diff, not only the subjects. Keep CI, tests and internal refactors out of the
user-facing notes.

### 2. Propose a number

| What changed | Bump |
| :-- | :-- |
| a command, option or key removed or renamed | major - `2.0.0` |
| a new option, button or capability | minor - `1.1.0` |
| fixes, wording, docs, CI, tests only | patch - `1.0.1` |

### 3. Ask before editing anything

Put it to the owner with `AskUserQuestion`: the computed number first, the neighbouring
ones as alternatives, each labelled with why it fits. Their answer wins. Never bump
without a reply.

### 4. Make the edits

- **`plugins/vero-todo/.claude-plugin/plugin.json`** - `version`. The only place a
  version has any effect. Never also in the marketplace entry.
- **`plugins/vero-todo/CHANGELOG.md`** - a new `## <version> - <YYYY-MM-DD>` at the top,
  user-facing, grouped, never raw commit subjects.
- Anything the release makes untrue in `README.md`, `plugins/vero-todo/README.md` (keep
  them byte-identical) or this file.
- Run `tests/smoke.sh`, `claude plugin test ./plugins/vero-todo` and both
  `claude plugin validate` commands, and report the result.

### 5. Hand back - never execute

No commit, no push, no tag. Stage the edits and hand the owner:

1. The one-line commit message.
2. **Release notes** for the GitHub Release body: the changelog entry as a standalone
   note, opening with one sentence on why anyone should care.
3. The commands:

```bash
git add -A && git commit -m "VeroToDo <version>" && git push
git tag v<version> && git push origin v<version>
gh release create v<version> --title "VeroToDo <version>" --notes-file notes.md
```

### What a release actually is

Users' marketplace is VeroPlugins, whose `vero-todo` entry follows this repository's
**`main`** (a `git-subdir` source, no ref), so pushing a bumped `version` to `main` **is**
the release; the tag and the GitHub Release announce it. The `v<version>` tag also runs
`.github/workflows/release.yml`, which sends `plugin-released` to VeroPlugins (secret
`VEROPLUGINS_DISPATCH_TOKEN`), whose CI then re-checks the entry against this repository.
A fix pushed without a version bump reaches nobody (the cache is keyed by version, at
`~/.claude/plugins/cache/vero-plugins/vero-todo/<version>/`), and unfinished work on
`main` ships the moment the version changes - keep it on a branch. Users update with
`/plugin marketplace update vero-plugins`, then `/plugin update vero-todo@vero-plugins`,
and a restart.

## Open ideas, not implemented

None yet.
