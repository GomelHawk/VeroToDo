import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Todo, TodoList, View } from '../types'
import { ITEM_PREFIX, MAX_ITEMS, MAX_TEXT, addOf, cleaned, doneKeyOf, isSentBox, isTooLong, itemKeysOf, itemOf, listOf, sessionAddOf, sessionOf, shownOf, straysOf, trigger, triggerOf } from './todos'
import type { SessionLink } from './todos'
import {
  MOVE_LABELS,
  REMOVE_LABELS,
  REPLACE_NO,
  REPLACE_QUESTION,
  REPLACE_YES,
  RESTART_NOTE,
  cacheDirOf,
  fillRefusedToast,
  legacyBand,
  legacyCopies,
  legacyMarkdown,
  legacyToast,
  moveSteps,
  removeSteps,
  sourceOf,
  stoppedBand,
  stoppedMarkdown,
  stoppedToast,
} from './source-check'
import type { LegacyCopy, ScopeSettings, Source } from './source-check'

// VeroToDo - Noted. Done.
// Keeps a short to-do list beside the chat: type todo: and a task to add it, tick it off when it is done.
//
// This module is the part every Vero plugin shares: the source check and its stopped
// mode, the command, the band above the prompt. Add your hooks below "the plugin's own
// hooks"; every one of them starts with `if (isStopped(v)) return next(e)`.

const PLUGIN = 'vero-todo'
const DISPLAY = 'VeroToDo'
// What the move leaves in place, for the stopped message: a phrase such as
// "VeroToDo's cache lives in ~/.cache/vero-todo". `undefined` when the plugin keeps nothing.
const KEEPS: string | undefined = "VeroToDo's list stays in its own storage in Claude Code's configuration folder"

const TOAST = {
  error: 'VeroToDo could not do that.',
  notAdded: 'VeroToDo could not save the task, so it was not added. It is still in the prompt box.',
  full: `VeroToDo: the list is full (${MAX_ITEMS} tasks), so this one was not added. It is still in the prompt box.`,
  tooLong: `VeroToDo: a task is at most ${MAX_TEXT} characters, so this one was not added. It is still in the prompt box.`,
  notEmptied: 'VeroToDo added the task but could not empty the prompt box: clear it before you press Enter, or the task is added again.',
  unreadable: 'VeroToDo could not read the list.',
  gone: 'VeroToDo: that task is no longer on the list.',
  paused: 'VeroToDo is paused: see the band above the prompt.',
  noSession: 'VeroToDo could not read this session, so the task was not added. It is still in the prompt box.',
  here: 'VeroToDo: that is the session you are in.',
}
// The line under the prompt when an item is added in place of a prompt.
const addedLine = (text: string, isSession = false) => `VeroToDo: added "${cleaned(text)}"${isSession ? ' with a link to this session' : ''}`
// A reason the engine gave, as one short line.
const oneLine = (why: string) => [...why].filter(ch => ch >= ' ' && ch !== '\u007f').join('').trim().slice(0, 60)

const INITIAL: View = { source: { kind: 'dev' } }
const view = atom({ plugin: 'vero-todo', key: 'view' } as const, INITIAL)

// The list: one for every session and project, kept in the plugin's store; `todos` is
// this session's copy, which the pane draws.
const PANE = 'vero-todo'
const TITLE = 'VeroToDo'
const EMPTY: TodoList = { shown: [], open: 0, done: 0, unreadable: 0 }
const todos = atom({ plugin: 'vero-todo', key: 'todos' } as const, EMPTY)

// Every item is kept under a key of its own, and its done flag under another, so an add
// never touches another item, Done and Undo touch only the flag, and Remove deletes the
// item's two keys. Each store call reads the store's file as it is then, and a write
// changes only its own key in it, under a lock.
const itemCount = async ($: EngineInterface) => (await $.store.keys()).filter(k => k.startsWith(ITEM_PREFIX)).length

// The newest MAX_READ item keys and the entries among them that are no items; a done
// flag whose item is gone (another window's Remove racing a Done) is never drawn.
async function readStore($: EngineInterface): Promise<{ list: Todo[]; unreadable: number; strays: string[] }> {
  const keys = await $.store.keys()
  const read = itemKeysOf(keys)
  const values = await Promise.all(read.map(key => $.store.get(key)))
  const list = listOf(read.map((key, i) => ({ key, value: values[i] })), keys)
  const unreadable = read.length - list.length
  return { list, unreadable, strays: straysOf(keys, MAX_STRAYS) }
}
// The most stray done flags one read removes.
const MAX_STRAYS = 10

// The stored list read again, so another session's changes are seen; stray done flags
// are removed one by one, quietly. One read at a time: a read asked for while one runs
// waits for it, and every further ask joins that one.
let reading: Promise<void> | undefined
let queued: Promise<void> | undefined
function load($: EngineInterface): Promise<void> {
  if (queued !== undefined) return queued
  if (reading === undefined) return (reading = refresh($).finally(() => (reading = undefined)))
  return (queued = reading
    .catch(() => undefined)
    .then(() => {
      queued = undefined
      return load($)
    }))
}
async function refresh($: EngineInterface) {
  const { list, unreadable, strays } = await readStore($)
  // the project decides which linked items are drawn; without it none are
  const [root, current] = await Promise.all([$.session.root().catch(() => undefined), $.session.id().catch(() => undefined)])
  await update($, todos, () => shownOf(list, unreadable, root, current))
  for (const key of strays) await $.store.delete(key).catch(() => undefined)
}

// A new task under a key of its own: the reason it was not added, or undefined. Below
// the cap in keys it answers after one listing; at it, the list is read and only the
// items that can be read count. The list is read again without holding the answer.
async function add($: EngineInterface, text: string, session?: SessionLink): Promise<string | undefined> {
  if ((await itemCount($)) >= MAX_ITEMS) {
    await load($)
    const { open, done } = await read($, todos)
    if (open + done >= MAX_ITEMS) return TOAST.full
  }
  const at = await $.clock.now()
  await $.store.set(ITEM_PREFIX + crypto.randomUUID(), session === undefined ? { text, at } : { text, at, session })
  void load($).catch(() => undefined)
  return undefined
}

// Done or Undo writes or deletes only the item's done flag, so it never brings back an
// item another window removed; one that is gone is left alone. An item kept with
// `isDone: true` in its own value is written once without it first.
async function setDone($: EngineInterface, t: Todo, isDone: boolean) {
  await stopAsking($)
  const stored = await $.store.get(t.key)
  const item = itemOf(stored)
  if (item === undefined) $.ui.toast(TOAST.gone)
  else {
    if (item.isDone) {
      const { isDone: _, ...rest } = stored as Record<string, unknown>
      await $.store.set(t.key, rest)
    }
    if (isDone) await $.store.set(doneKeyOf(t.key), true)
    else await $.store.delete(doneKeyOf(t.key))
  }
  await load($)
}

// Remove asks first: the item's buttons become "Remove? [ Yes ] [ No ]", one item at a
// time; any other press on the list, a reopen, a close or /clear forgets the question.
const askRemove = ($: EngineInterface, t: Todo) => update($, view, cur => ({ ...cur, asking: t.key }))
const stopAsking = ($: EngineInterface) => update($, view, cur => ({ ...cur, asking: undefined }))

async function remove($: EngineInterface, t: Todo) {
  await stopAsking($)
  await $.store.delete(t.key)
  await $.store.delete(doneKeyOf(t.key))
  await load($)
}

// The session a linked item is added for: this one, by its id and project root.
async function thisSession($: EngineInterface): Promise<SessionLink | undefined> {
  const [id, root] = await Promise.all([$.session.id(), $.session.root()])
  return sessionOf({ id, root })
}

// `$.state` is the session's: after a switch the source is carried over and the list read
// again from the store, so an open pane does not draw an empty list.
async function afterSwitch($: EngineInterface, before: View) {
  await update($, view, () => ({ ...INITIAL, source: before.source, legacy: before.legacy, isStartDone: before.isStartDone })).catch(() => undefined)
  if (!isStopped(before)) void load($).catch(() => undefined)
}

// Open switches to the linked session, as /resume does. Where the engine cannot switch now
// (a turn runs, a dialog is open, not the terminal), `/resume <id>` is put into an empty
// prompt box for Enter, or named in a toast.
async function openSession($: EngineInterface, t: Todo) {
  await stopAsking($)
  const id = t.session?.id
  if (id === undefined) return
  if (id === (await $.session.id())) {
    $.ui.toast(TOAST.here)
    return
  }
  // the engine raises no session.load hook of this plugin's own for this call, so the
  // switch's after-work is done here
  const before = await read($, view)
  const loaded = await $.session.load({ id }).catch(() => undefined)
  if (loaded !== undefined) {
    if (loaded.skip !== undefined) $.ui.toast(`VeroToDo could not open that session: ${oneLine(loaded.skip)}.`, { timeoutMs: 8000 })
    else await afterSwitch($, before)
    return
  }
  const command = `/resume ${id}`
  const { text } = await $.prompt.read()
  const filled = text.trim() === '' ? await $.prompt.fill({ text: command, mode: 'replace' }) : { isFilled: false }
  $.ui.toast(
    filled.isFilled ? `VeroToDo cannot switch sessions right now: press Enter to run ${command}.` : `VeroToDo cannot switch sessions right now: run ${command}.`,
    { timeoutMs: 8000 },
  )
}

// After an add the box is emptied, but only while it still holds the prompt sent.
async function emptyBox($: EngineInterface, sent: string) {
  const box = await $.prompt.read()
  const filled = isSentBox(box.text, sent) ? await $.prompt.fill({ text: '', mode: 'replace' }) : { isFilled: false }
  if (!filled.isFilled) $.ui.toast(TOAST.notEmptied)
}

async function openPane($: EngineInterface) {
  await stopAsking($)
  await load($)
  return $.ui.open({ id: PANE, title: TITLE, focus: true, closeOnEscape: true })
}

// A session starting with open tasks opens the list without the keys; an empty list,
// done tasks only or a list that cannot be read open nothing and say nothing.
// A pane opened unasked may not be drawn: no surface is attached yet (the desktop app's
// page comes after the session starts), or the surface places none. So the open is tried
// again a moment later, and again when a surface attaches (`session.attach`); where it
// still is not drawn, one toast says how many tasks are open and how to see them.
const START_RETRY_MS = 1500
let startTry = 0
// the start's open is settled: the list was drawn, the toast was shown, or none was due
let isStartSettled = true

const openTasksToast = (open: number, why: string) => {
  const reason = oneLine(why)
  return `VeroToDo: ${open} open ${open === 1 ? 'task' : 'tasks'} - type ## to see ${open === 1 ? 'it' : 'them'}${reason === '' ? '' : ` (the list did not open by itself: ${reason})`}.`
}

async function openAtStart($: EngineInterface) {
  const mine = ++startTry
  await load($)
  const { open } = await read($, todos)
  if (open === 0) {
    isStartSettled = true
    return
  }
  const first = await $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true })
  if (first.isPlaced) {
    isStartSettled = true
    return
  }
  await $.clock.sleep(START_RETRY_MS)
  // a later try took over (a surface attached), or the list is settled meanwhile
  if (mine !== startTry || isStartSettled) return
  const again = await $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true })
  isStartSettled = true
  if (!again.isPlaced) $.ui.toast(openTasksToast(open, again.reason), { timeoutMs: 8000 })
}

// A new session or turn starts from nothing, except where this copy came from (re-read,
// never forgotten) and whether the list's open at start has run.
const reset = ($: EngineInterface) =>
  update($, view, cur => ({ ...INITIAL, source: cur.source, legacy: cur.legacy, isStartDone: cur.isStartDone }))

// --- the source check -------------------------------------------------------------------
// VeroToDo works only when installed from VeroPlugins (the `vero-plugins` marketplace) or
// loaded as a development copy. A copy from any other marketplace is stopped: every hook
// passes through, and the band above the prompt holds the commands that move it. A home
// copy beside an older copy of itself (enabled in the settings under another marketplace)
// stops too, so two copies never act together.

async function checkSource($: EngineInterface): Promise<{ source: Source; legacy?: LegacyCopy }> {
  try {
    let root = $.plugin.root
    let source = sourceOf(root)
    if (source.kind === 'dev') {
      // the test seam: only a development copy consults it, so no installed copy can opt out
      const testRoot = await $.env.get('VERO_TEST_ROOT')
      if (testRoot) source = sourceOf((root = testRoot))
    }
    if (source.kind !== 'home') return { source }
    const sources: ScopeSettings[] = []
    for (const scope of ['user', 'project', 'local'] as const) {
      sources.push({ scope, settings: await $.settings.read({ source: scope }).catch(() => undefined) })
    }
    // an old copy counts only when its install folder exists: a settings line alone never pauses
    for (const legacy of legacyCopies(PLUGIN, sources)) {
      const dir = cacheDirOf(root, legacy.marketplace, PLUGIN)
      if (dir !== undefined && (await $.fs.exists(dir).catch(() => false))) return { source, legacy }
    }
    return { source }
  } catch {
    return { source: { kind: 'dev' } }
  }
}

const isStopped = (v: View) => v.source.kind === 'foreign' || v.legacy !== undefined

// While a copy works, its source is re-read at most this often: another copy appearing
// beside it mid-session is rare, and the band tells the person to restart anyway. A
// stopped copy re-reads on every turn, so the old copy's removal is seen at the next Enter.
const RECHECK_MS = 10_000
let checkedAt = -Infinity

async function refreshSource($: EngineInterface, isForced: boolean): Promise<{ source: Source; legacy?: LegacyCopy }> {
  const v = await read($, view)
  const now = await $.clock.now()
  if (!isForced && !isStopped(v) && now - checkedAt < RECHECK_MS) return { source: v.source, legacy: v.legacy }
  checkedAt = now
  return checkSource($)
}

// The stopped message: the command's answer.
function stoppedMessage(v: View): string {
  if (v.legacy !== undefined) return legacyMarkdown(DISPLAY, PLUGIN, v.legacy)
  return stoppedMarkdown(DISPLAY, PLUGIN, v.source.kind === 'foreign' ? v.source.marketplace : '', KEEPS)
}

// Puts one move command into the prompt box, for the person to press Enter on. A draft
// already there is never overwritten without asking.
async function fillCommand($: EngineInterface, command: string, isConfirmed = false) {
  if (!isConfirmed) {
    const { text } = await $.prompt.read()
    if (text.trim() !== '' && text !== command) {
      await update($, view, cur => ({ ...cur, confirmingFill: command }))
      return
    }
  }
  await update($, view, cur => ({ ...cur, confirmingFill: undefined }))
  const filled = await $.prompt.fill({ text: command, mode: 'replace' })
  if (!filled.isFilled) $.ui.toast(fillRefusedToast(DISPLAY))
}

// Every press runs through here, so a failure is a toast rather than an unhandled
// rejection.
const pressed = ($: EngineInterface, work: () => Promise<unknown>) => () => {
  void work().catch(() => $.ui.toast(TOAST.error))
}

// What `/vero-todo` answers while the plugin works: the name, the slogan, what it does.
// Extend it with the plugin's state and its options' values.
function statusText(what: string, list: TodoList): string {
  return [
    '**VeroToDo** - *Noted. Done.*',
    '',
    'Keeps a short to-do list beside the chat: type todo: and a task to add it, tick it off when it is done.',
    '',
    `Type \`${what}\` in an empty prompt box, or run \`/vero-todo\`, to open the list. A one-line prompt that ` +
      'starts with `todo:` or `#todo:` (any case) is added to the list instead of going to Claude, and the list ' +
      'opens while you keep typing in the prompt; so does a session that starts with open tasks. **Done** strikes an item through (press it again to undo), ' +
      '**Remove** asks **Remove?** and deletes it on **Yes**. The list is the same in every session and project.',
    '',
    'A prompt that starts with `todo-session:` or `todo: session:` adds the comment with a link to the session you are in. ' +
      'Such items are listed under the plain ones, only in that project; **Open** switches back to the session, as `/resume` does.',
    '',
    `Now: ${list.open} open, ${list.done} done.`,
    '',
    'Options (change them in `/config`):',
    `- \`trigger\`: **${what}** - what opens the list; two to four punctuation characters, not \`@@\`, \`~~\`, \`//\` or \`--\``,
  ].join('\n')
}

export const register: Register = (on, config) => {
  const what = triggerOf(config.trigger)

  // It fires again on an enable, a worker respawn, a reload or an option changed in
  // /config, never on /clear; the list opens at start only once in the process.
  // Each step fails quiet: the session starts whatever happens here.
  on('session.start', async ($, e, next) => {
    const { source, legacy } = await refreshSource($, true).catch(() => ({ source: INITIAL.source, legacy: undefined }))
    // due once a start: not for a stopped copy, and not again after a reload
    const isDue = !isStopped({ ...INITIAL, source, legacy }) && (await read($, view).then(v => v.isStartDone !== true, () => false))
    // with nobody at the prompt nothing opens now; a surface attaching later still may
    const isOpening = isDue && e.isInteractive
    startTry++
    isStartSettled = !isDue
    await update($, view, cur => ({ ...INITIAL, source, legacy, isStartDone: cur.isStartDone || isOpening })).catch(() => undefined)
    await $.command
      .register({
        name: 'vero-todo',
        description: 'VeroToDo: opens your to-do list; describes the plugin',
      })
      .catch(() => undefined)
    // stopped: the command answers, the band says how to move; nothing else happens
    if (legacy !== undefined) $.ui.toast(legacyToast(DISPLAY, legacy), { timeoutMs: 8000 })
    else if (source.kind === 'foreign') $.ui.toast(stoppedToast(DISPLAY, source.marketplace), { timeoutMs: 8000 })
    const started = await next(e)
    // read once the session has started, so a slow store never holds it
    if (isOpening) void openAtStart($).catch(() => undefined)
    return started
  })

  // A surface joined (the desktop app's page, a phone): the start's open, if it is still
  // owed, has somewhere to be drawn now.
  on('session.attach', async ($, e, next) => {
    const joined = await next(e)
    if (isStartSettled) return joined
    const v = await read($, view)
    if (isStopped(v)) return joined
    await update($, view, cur => ({ ...cur, isStartDone: true }))
    void openAtStart($).catch(() => undefined)
    return joined
  }).catch(($, e, next) => next(e))

  // A /clear ends the conversation with no session.start after it, and the plugin goes
  // on: reset only what belongs to the conversation, keep what a later hook needs (the
  // source, an open pane's content), and never leave a pane open without its content.
  on('session.end', async ($, e, next) => {
    const done = await next(e)
    await reset($).catch(() => undefined)
    return done
  })

  // `$.state` is the session's: after a /clear or /resume the open pane would read an
  // empty list, so the source is carried over and the list read again from the store.
  on('session.load', async ($, e, next) => {
    const before = await read($, view).catch(() => undefined)
    const loaded = await next(e)
    if (before === undefined || loaded.skip !== undefined) return loaded
    await afterSwitch($, before)
    return loaded
  }).catch(($, e, next) => next(e))

  // The source is read again each turn: an install or uninstall mid-session is picked up
  // here (every turn while stopped, at most every 10 s while working).
  on('turn.start', async ($, e, next) => {
    try {
      const { source, legacy } = await refreshSource($, false)
      const isMain = e.agentId === undefined
      // a subagent's turn leaves a pending "Remove?" alone
      await update($, view, cur => ({ ...INITIAL, source, legacy, isStartDone: cur.isStartDone, asking: isMain ? undefined : cur.asking }))
      // another session may have changed the list: it is read again at each main turn,
      // never holding the turn
      if (!isStopped({ ...INITIAL, source, legacy }) && isMain) void load($).catch(() => undefined)
    } catch {
      // the turn starts whatever happens here
    }
    return next(e)
  })

  on('command.run', { command: 'vero-todo' }, async ($) => {
    const v = await read($, view)
    if (isStopped(v)) return { text: stoppedMessage(v) }
    await openPane($).catch(() => $.ui.toast(TOAST.error))
    return { text: statusText(what, await read($, todos)) }
  }).catch(() => ({ text: TOAST.error }))

  // The band above the prompt: nothing, unless this copy is stopped. Then the reason and
  // the buttons that put the move commands into the prompt box, with what the plugins
  // beneath drew kept under it. No ×: the row stays until the copy is moved.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const v = await read($, view)
    if (e.props.hasSurvey || !isStopped(v)) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const below = await next(e)
    const legacy = v.legacy
    const marketplace = v.source.kind === 'foreign' ? v.source.marketplace : ''
    const fill = (command: string, isConfirmed = false) => pressed($, () => fillCommand($, command, isConfirmed))

    const buttons =
      v.confirmingFill !== undefined ? (
        <Box flexDirection="row" gap={1}>
          <Text>{REPLACE_QUESTION}</Text>
          <Button key="vero-todo-move:replace" variant="primary" onPress={fill(v.confirmingFill, true)}>
            {REPLACE_YES}
          </Button>
          <Button key="vero-todo-move:cancel" onPress={pressed($, () => update($, view, cur => ({ ...cur, confirmingFill: undefined })))}>
            {REPLACE_NO}
          </Button>
        </Box>
      ) : legacy !== undefined ? (
        <Box flexDirection="row" gap={2}>
          {removeSteps(PLUGIN, legacy).map((command, i) => (
            <Button key={`vero-todo-move:remove-${i + 1}`} onPress={fill(command)}>
              {REMOVE_LABELS[i]}
            </Button>
          ))}
          <Text dimColor>{RESTART_NOTE}</Text>
        </Box>
      ) : (
        <Box flexDirection="row" gap={2}>
          {moveSteps(PLUGIN, marketplace).map((command, i) => (
            <Button key={`vero-todo-move:${i + 1}`} onPress={fill(command)}>
              {MOVE_LABELS[i]}
            </Button>
          ))}
          <Text dimColor>{RESTART_NOTE}</Text>
        </Box>
      )

    return (
      <Box flexDirection="column">
        <Text>{legacy !== undefined ? legacyBand(DISPLAY, legacy) : stoppedBand(DISPLAY, marketplace)}</Text>
        {buttons}
        {below}
      </Box>
    )
  }).catch(($, e, next) => next(e))

  // --- the plugin's own hooks ----------------------------------------------------------

  // The trigger, typed into a box holding nothing else: the box is left empty and the
  // list opens a moment later, once the editor has drawn that answer.
  on('prompt.edit', async ($, e, next) => {
    const v = await read($, view)
    if (isStopped(v)) return next(e)
    const box = trigger(e, what)
    if (box === undefined) return next(e)
    void $.clock
      .sleep(50)
      .then(() => openPane($))
      .catch(() => $.ui.toast(TOAST.error))
    return box
  }).catch(($, e, next) => next(e))

  // `todo: <task>` sent as a prompt: the task is added, the prompt never reaches Claude,
  // the box is emptied (a dropped prompt stays in it) and the list opens without taking
  // the keyboard. Only a prompt the person typed and sent from the prompt box, with
  // nothing attached: one from another session, a channel, a schedule, a plugin or the
  // SDK passes as it is.
  on('prompt.submit', async ($, e, next) => {
    const v = await read($, view)
    if (isStopped(v) || e.origin.kind !== 'composer' || e.isMeta || e.command !== undefined || e.attachments?.length) return next(e)
    const linked = sessionAddOf(e.text)
    const text = linked ?? addOf(e.text)
    if (text === undefined) return next(e)
    const session = linked === undefined ? undefined : await thisSession($).catch(() => undefined)
    // not added: the reason, and the prompt stays in the box, sent nowhere
    const refused = isTooLong(text)
      ? TOAST.tooLong
      : linked !== undefined && session === undefined
        ? TOAST.noSession
        : await add($, text, session).catch(() => TOAST.notAdded)
    if (refused !== undefined) {
      $.ui.toast(refused, { timeoutMs: 8000 })
      return { drop: refused }
    }
    void $.clock
      .sleep(50)
      .then(() => emptyBox($, e.text))
      .then(() => $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true }))
      .catch(() => $.ui.toast(TOAST.error))
    return { drop: addedLine(text, session !== undefined) }
  }).catch(($, e, next) => next(e))

  // The list: the plain items, then under a line the items linked to a session of this
  // project; each part open items first, then done ones struck through, each with its
  // buttons under its text; at most 50, then how many more. A list that cannot be read is
  // one dim line.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const v = await read($, view)
    if (isStopped(v)) return <Text dimColor>{TOAST.paused}</Text>
    const { shown, open, done, unreadable, current } = await read($, todos)
    const asking = v.asking
    const list = shown.map(t => ({ ...t, text: cleaned(t.text) }))
    const plain = list.filter(t => t.session === undefined)
    const linked = list.filter(t => t.session !== undefined)
    const more = open + done - list.length
    const row = (t: Todo) => (
      <Box key={`vero-todo-item-${t.id}`} flexDirection="column" marginTop={1}>
        <Box flexDirection="row">
          <Text dimColor={t.isDone}>{t.isDone ? '✓ ' : '• '}</Text>
          <Text strikethrough={t.isDone} dimColor={t.isDone}>
            {t.text}
          </Text>
        </Box>
        {t.session !== undefined && (
          <Box paddingLeft={2}>
            <Text dimColor>{t.session.id === current ? 'this session' : `/resume ${t.session.id}`}</Text>
          </Box>
        )}
        {asking === t.key && (
          <Box flexDirection="row" gap={1} paddingLeft={2}>
            <Text>Remove?</Text>
            <Button key={`vero-todo-yes-${t.id}`} variant="primary" onPress={pressed($, () => remove($, t))}>
              Yes
            </Button>
            <Button key={`vero-todo-no-${t.id}`} onPress={pressed($, () => stopAsking($))}>
              No
            </Button>
          </Box>
        )}
        {asking !== t.key && (
          <Box flexDirection="row" gap={1} paddingLeft={2}>
            {t.session !== undefined && t.session.id !== current && (
              <Button key={`vero-todo-open-${t.id}`} variant="primary" onPress={pressed($, () => openSession($, t))}>
                Open
              </Button>
            )}
            <Button key={`vero-todo-done-${t.id}`} onPress={pressed($, () => setDone($, t, !t.isDone))}>
              {t.isDone ? 'Undo' : 'Done'}
            </Button>
            <Button key={`vero-todo-remove-${t.id}`} onPress={pressed($, () => askRemove($, t))}>
              Remove
            </Button>
          </Box>
        )}
      </Box>
    )
    return (
      <Box flexDirection="column">
        <Text dimColor>Add an item: type "todo: ..." in the prompt and press Enter; "todo-session: ..." links it to this session.</Text>
        {list.length === 0 && (
          <Box marginTop={1}>
            <Text dimColor>Nothing to do.</Text>
          </Box>
        )}
        {plain.map(row)}
        {linked.length > 0 && (
          <Box key="vero-todo-sessions" marginTop={1}>
            <Text dimColor>{'── Sessions in this project ──'}</Text>
          </Box>
        )}
        {linked.map(row)}
        {more > 0 && (
          <Box marginTop={1}>
            <Text dimColor>{`and ${more} more`}</Text>
          </Box>
        )}
        {unreadable > 0 && (
          <Box marginTop={1}>
            <Text dimColor>{`Left out: ${unreadable} stored ${unreadable === 1 ? 'entry' : 'entries'} VeroToDo cannot read.`}</Text>
          </Box>
        )}
      </Box>
    )
  }).catch(($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>{TOAST.unreadable}</Text>
  })

  // Closing the list forgets a pending "Remove?".
  on('ui.close', { id: PANE }, async ($, e, next) => {
    await stopAsking($)
    return next(e)
  }).catch(($, e, next) => next(e))
}
