import { describe, expect, mock, test } from 'claude-code/testing'
import type { Plugin, TestBody } from 'claude-code/testing'
import type { On, PromptEditInput, PromptEditResult, PromptOrigin } from 'claude-code'

// The plugin's own behaviour, driven through the engine on both surfaces: ## and the
// command open the list, `todo:` adds an item instead of a prompt, Done and Remove, the
// list kept in the store, a stopped copy does none of it. Hooks beneath the plugin stand
// for the store, the prompt box, the panes and the toasts.

type World = {
  env?: Record<string, string>
  // how many opens of the pane come back undrawn, and why
  unplaced?: number
  unplacedWhy?: string
  store?: Record<string, unknown>
  // what the prompt box holds at first
  box?: string
  failSet?: boolean
  failRead?: boolean
  // reads fail once something was written
  failReadAfterSet?: boolean
  // store.keys answers only after this many ms of the clock, and then fails
  slowFailingRead?: number
  cannotFill?: boolean
  // store.get answers only after this many ms of the clock
  slowGet?: number
  // run after each store.keys: another session writing in between
  meanwhile?: (kept: Map<string, unknown>) => void
  // run before each store call works on the store: another window's calls in between
  before?: (kept: Map<string, unknown>) => void
  // the session's id (default S1) and project root (default /repo); the id cannot be read
  sessionId?: string
  root?: string
  failSessionId?: boolean
  // the engine cannot switch sessions now (a turn runs), or a hook refuses the switch
  cannotLoad?: boolean
  skipLoad?: string
}

function fakeWorld(on: On, world: World = {}) {
  const seen = {
    toasts: [] as string[],
    opened: [] as { id: string; focus?: boolean }[],
    filled: [] as string[],
    sent: [] as string[],
    sets: 0,
    // the prompt box, as the engine keeps it: Enter empties it, a prompt dropped is handed
    // back to it, a fill replaces it, the person types into it
    box: world.box ?? '',
    calls: { keys: 0, get: 0, set: 0, delete: 0 },
    got: [] as string[],
    loaded: [] as (string | undefined)[],
    sessionId: world.sessionId ?? 'S1',
  }
  // the plugin's store, in memory, so a test can read what was kept; as the engine's,
  // each call works on the store as it is at that moment: a get reads a copy, a set
  // writes its own key (one already there keeps its place), keys come in the order set
  const kept = new Map<string, unknown>(Object.entries(world.store ?? {}))
  on('store.get', async ($, e) => {
    world.before?.(kept)
    seen.calls.get++
    seen.got.push(e.key)
    if (world.slowGet !== undefined) await clock.sleep(world.slowGet)
    if (world.failRead) throw new Error('read failed')
    const value = kept.get(e.key)
    return { value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) }
  })
  on('store.set', ($, e) => {
    world.before?.(kept)
    seen.calls.set++
    seen.sets++
    if (world.failSet) throw new Error('over 4 MiB')
    kept.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('store.delete', ($, e) => {
    world.before?.(kept)
    seen.calls.delete++
    kept.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', async () => {
    world.before?.(kept)
    seen.calls.keys++
    if (world.slowFailingRead !== undefined) {
      await clock.sleep(world.slowFailingRead)
      throw new Error('read failed')
    }
    if (world.failRead || (world.failReadAfterSet && seen.sets > 0)) throw new Error('read failed')
    const keys = [...kept.keys()]
    world.meanwhile?.(kept)
    return { value: keys }
  })
  const clock = mock.clock(on)
  on('env.get', ($, e) => ({ value: world.env?.[e.name] }))
  on('settings.read', () => ({ value: {} }))
  on('prompt.edit', ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
  on('prompt.read', () => ({ value: { text: seen.box, cursor: seen.box.length } }))
  on('prompt.fill', ($, e) => {
    if (world.cannotFill) return { isFilled: false, refusal: 'dialog' as const, text: seen.box, cursor: 0 }
    seen.filled.push(e.text)
    seen.box = e.text
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  let unplacedLeft = world.unplaced ?? 0
  on('ui.open', ($, e) => {
    seen.opened.push({ id: e.id, focus: e.focus })
    if (unplacedLeft > 0) {
      unplacedLeft--
      return { value: { isPlaced: false, reason: world.unplacedWhy ?? 'no-surface' } }
    }
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('session.id', () => {
    if (world.failSessionId) throw new Error('no session')
    return { value: seen.sessionId }
  })
  on('session.root', () => ({ value: world.root ?? '/repo' }))
  // a switch of session, as /resume makes it
  on('session.load', async ($, e, next) => {
    seen.loaded.push(e.id)
    if (world.cannotLoad) throw new Error('a turn is running')
    if (world.skipLoad !== undefined) return { skip: world.skipLoad }
    return next(e)
  })
  // a surface joining the session, as the engine answers it
  on('session.attach', ($, e) => ({ clientId: e.clientId }) as never)
  // the prompt reaching Claude
  on('prompt.submit', ($, e) => {
    seen.sent.push(e.text)
    return { text: e.text }
  })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.end', () => ({ sessionId: 'S1' }))
  on('turn.start', () => ({ turnId: 'T1' }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.toast', ($, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  return Object.assign(seen, { clock, kept })
}

type T = Parameters<TestBody>[0]
type Surface = 'terminal' | 'desktop'
type Seen = ReturnType<typeof fakeWorld>

const start = ($: T, surface: Surface) => $.session.start({ cwd: '/repo', surface, isInteractive: true })
const editor = ($: T) => $.prompt as unknown as { edit: (e: PromptEditInput) => Promise<PromptEditResult> }
const typeAt = ($: T, text: string, cursor: number, inputText = '#') =>
  editor($).edit({ origin: { kind: 'composer' }, text, cursor, start: cursor, end: cursor, inputText })
// keys typed one by one at the cursor, as the person types them
async function typeKeys($: T, box: { text: string; cursor: number }, keys: string) {
  for (const k of keys) box = await typeAt($, box.text, box.cursor, k)
  return box
}
const COMPOSER: PromptOrigin = { kind: 'composer' }
// How the box held the prompt and what happens meanwhile: `shown` what the box showed (a
// collapsed paste as its placeholder; by default the prompt), `midTurn` sent while a turn
// runs, so the hook gets it trimmed, `typed` what the person typed into the emptied box
// before the hook answered; a dropped prompt is handed back ahead of it.
type Sending = { shown?: string; midTurn?: boolean; typed?: string }
async function send($: T, seen: Seen, text: string, origin: PromptOrigin = COMPOSER, more: object = {}, how: Sending = {}) {
  const isBox = origin.kind === 'composer'
  if (isBox) seen.box = how.typed ?? ''
  const out = await $.prompt.submit({ text: how.midTurn ? text.trim() : text, wait: false, origin, ...more } as Parameters<T['prompt']['submit']>[0])
  if (isBox && 'drop' in out) seen.box = [how.shown ?? text, seen.box].filter(t => t !== '').join('\n')
  return out
}
const openList = ($: T) =>
  $.command.run({ command: 'vero-todo', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })

// Something closing the list, as the person's close does: a plugin of the test's own,
// since the test has no close of its own to call.
const CLOSER: Plugin = {
  name: 'closer',
  register(on) {
    on('command.run', { command: 'close-list' }, async $ => {
      await $.ui.close({ id: 'vero-todo' })
      return { text: '' }
    })
  },
}
const closeList = ($: T) =>
  $.command.run({ command: 'close-list', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })

const PANE = { title: 'VeroToDo', isFocused: true, bodyColumns: 80, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 30 }, view: {} }
const mountPane = ($: T, surface: Surface) => $.ui.mount({ plugin: 'vero-todo', surface, component: 'Pane', props: PANE, requestId: 'vero-todo' })
type Pane = Awaited<ReturnType<typeof mountPane>>
const items = async (pane: Pane) =>
  (await pane.findAll({ type: 'Text' })).filter(t => t.props.strikethrough !== undefined).map(t => `${t.props.strikethrough ? '~' : ''}${t.text}`)
const buttons = async (pane: Pane) => (await pane.findAll({ type: 'Button' })).map(b => b.key)
const texts = async (pane: Pane) => (await pane.findAll({ type: 'Text' })).map(t => t.text)

const ITEM = (text: string, at = 1) => ({ text, at })
const stored = (seen: Seen) =>
  [...seen.kept.entries()].filter(([k]) => k.startsWith('t:')).map(([k, v]) => ({ ...(v as { text: string }), isDone: seen.kept.has(`d:${k.slice(2)}`) }))
const FOREIGN = '/h/.claude/plugins/cache/vero-old/vero-todo/0.1.0'
const NOT_ADDED = 'VeroToDo could not save the task, so it was not added. It is still in the prompt box.'
const NOT_EMPTIED = 'VeroToDo added the task but could not empty the prompt box: clear it before you press Enter, or the task is added again.'

for (const surface of ['terminal', 'desktop'] as const) {
  describe(`VeroToDo on ${surface}`, () => {
    test('## in an empty box opens the list and leaves the box empty', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      expect(await typeKeys($, { text: '', cursor: 0 }, '##')).toEqual({ text: '', cursor: 0 })
      await seen.clock.advance(50)
      expect(seen.opened).toEqual([{ id: 'vero-todo', focus: true }])
    })

    test('## with anything else in the box is typed as usual', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      expect(await typeKeys($, { text: '', cursor: 0 }, 'a##')).toEqual({ text: 'a##', cursor: 3 })
      expect(await typeKeys($, { text: 'Summary', cursor: 0 }, '## ')).toEqual({ text: '## Summary', cursor: 3 })
      expect(await typeKeys($, { text: 'intro\n', cursor: 6 }, '## x')).toEqual({ text: 'intro\n## x', cursor: 10 })
      await seen.clock.advance(50)
      expect(seen.opened).toEqual([])
    })

    test('todo: adds an item instead of a prompt, empties the box and shows the list without the keys', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      const out = await send($, seen, 'todo: send email for managers')
      expect(out).toEqual({ drop: 'VeroToDo: added "send email for managers"' })
      expect(seen.sent).toEqual([])
      await seen.clock.advance(50)
      expect(seen.filled).toEqual([''])
      expect(seen.opened).toEqual([{ id: 'vero-todo', focus: undefined }])
      expect(stored(seen).map(t => [t.text, t.isDone])).toEqual([['send email for managers', false]])
      expect([...seen.kept.keys()][0]).toMatch(/^t:[A-Za-z0-9-]+$/)
      expect(seen.toasts).toEqual([])
    })

    test('any other prompt goes to Claude untouched', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      for (const text of ['what is left todo: nothing', 'todo:\nplease explain this stack trace', 'TODO: fix\nthe tests', '  todo: two\n\nlines  ']) {
        await send($, seen, text)
        await send($, seen, text, COMPOSER, {}, { midTurn: true })
      }
      expect(seen.sent).toEqual([
        'what is left todo: nothing',
        'what is left todo: nothing',
        'todo:\nplease explain this stack trace',
        'todo:\nplease explain this stack trace',
        'TODO: fix\nthe tests',
        'TODO: fix\nthe tests',
        '  todo: two\n\nlines  ',
        'todo: two\n\nlines',
      ])
      expect(seen.kept.size).toBe(0)
    })

    test('white space around a one-line todo: is no part of it: taken alike when idle and mid-turn (sent trimmed)', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      for (const text of ['  todo: x', '\ttodo: x', 'todo: x\n\n', '\n\ntodo: x', ' #todo: x \r\n']) {
        expect(await send($, seen, text)).toEqual({ drop: 'VeroToDo: added "x"' })
        expect(await send($, seen, text, COMPOSER, {}, { midTurn: true })).toEqual({ drop: 'VeroToDo: added "x"' })
      }
      expect(seen.sent).toEqual([])
      expect(stored(seen).length).toBe(10)
    })

    test('a task longer than 500 characters is not added: a toast, the prompt kept in the box', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      const prompt = 'todo: ' + 'x'.repeat(501)
      const tooLong = 'VeroToDo: a task is at most 500 characters, so this one was not added. It is still in the prompt box.'
      expect(await send($, seen, prompt)).toEqual({ drop: tooLong })
      await seen.clock.advance(50)
      expect(seen.toasts).toEqual([tooLong])
      expect(seen.box).toBe(prompt)
      expect(seen.filled).toEqual([])
      expect(seen.opened).toEqual([])
      expect(seen.sent).toEqual([])
      expect(seen.kept.size).toBe(0)
      expect(await send($, seen, 'todo: ' + 'y'.repeat(500))).toEqual({ drop: `VeroToDo: added "${'y'.repeat(500)}"` })
      expect(stored(seen).map(t => t.text)).toEqual(['y'.repeat(500)])
    })

    test('a todo: from anywhere but the person\'s prompt box goes on untouched', async ($, on) => {
      const seen = fakeWorld(on, { box: 'my own draft' })
      await start($, surface)
      const origins: PromptOrigin[] = [
        { kind: 'peer' },
        { kind: 'peer-send-message' },
        { kind: 'plugin', name: 'other' },
        { kind: 'plugin', name: 'other', asUser: true },
        { kind: 'channel', server: 'slack' },
        { kind: 'slack-ping' },
        { kind: 'sdk' },
        { kind: 'bridge' },
        { kind: 'task-notification' },
        { kind: 'scheduled-trigger' },
        { kind: 'unclassified' },
      ]
      for (const origin of origins) await send($, seen, 'todo: from elsewhere', origin)
      await seen.clock.advance(50)
      expect(seen.sent.length).toBe(origins.length)
      expect(seen.kept.size).toBe(0)
      expect(seen.filled).toEqual([])
      expect(seen.opened).toEqual([])
    })

    test('a todo: with an image attached goes to Claude', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      await send($, seen, 'todo: look at this', COMPOSER, { attachments: [{ type: 'image', mediaType: 'image/png' }] })
      expect(seen.sent).toEqual(['todo: look at this'])
      expect(seen.kept.size).toBe(0)
    })

    test('a task that cannot be saved: a toast, the prompt kept in the box, nothing sent', async ($, on) => {
      const seen = fakeWorld(on, { failSet: true })
      await start($, surface)
      expect(await send($, seen, 'todo: x')).toEqual({ drop: NOT_ADDED })
      await seen.clock.advance(50)
      expect(seen.toasts).toEqual([NOT_ADDED])
      expect(seen.sent).toEqual([])
      expect(seen.filled).toEqual([])
      expect(seen.opened).toEqual([])
    })

    test('a store that cannot be read: nothing written, nothing sent, a toast', async ($, on) => {
      const seen = fakeWorld(on, { failRead: true })
      await start($, surface)
      expect(await send($, seen, 'todo: x')).toEqual({ drop: NOT_ADDED })
      expect(seen.sets).toBe(0)
      expect(seen.sent).toEqual([])
      expect(seen.toasts).toEqual([NOT_ADDED])
    })

    test('a task saved but not read back is still reported added, never added twice', async ($, on) => {
      const seen = fakeWorld(on, { failReadAfterSet: true })
      await start($, surface)
      expect(await send($, seen, 'todo: x')).toEqual({ drop: 'VeroToDo: added "x"' })
      expect(stored(seen).map(t => t.text)).toEqual(['x'])
      expect(seen.toasts).toEqual([])
    })

    test('the box is emptied only while it holds the prompt sent; otherwise a toast', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      await send($, seen, 'todo: x')
      expect(seen.box).toBe('todo: x')
      // the person types on before the plugin reads the box
      seen.box += 'y'
      await seen.clock.advance(50)
      expect(seen.filled).toEqual([])
      expect(seen.box).toBe('todo: xy')
      expect(seen.toasts).toEqual([NOT_EMPTIED])
      expect(stored(seen).map(t => t.text)).toEqual(['x'])
    })

    test('sent mid-turn with more typed since: the prompt handed back ahead of it, the box left alone, a toast', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      expect(await send($, seen, '  todo: x', COMPOSER, {}, { midTurn: true, typed: 'next question' })).toEqual({ drop: 'VeroToDo: added "x"' })
      await seen.clock.advance(50)
      expect(seen.box).toBe('  todo: x\nnext question')
      expect(seen.filled).toEqual([])
      expect(seen.toasts).toEqual([NOT_EMPTIED])
    })

    test('sent mid-turn with nothing typed since: the box is emptied', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      await send($, seen, ' todo: x ', COMPOSER, {}, { midTurn: true })
      await seen.clock.advance(50)
      expect(seen.filled).toEqual([''])
      expect(seen.box).toBe('')
      expect(seen.toasts).toEqual([])
    })

    test('a box that refuses to be emptied: a toast', async ($, on) => {
      const seen = fakeWorld(on, { cannotFill: true })
      await start($, surface)
      await send($, seen, 'todo: x')
      await seen.clock.advance(50)
      expect(seen.toasts).toEqual([NOT_EMPTIED])
    })

    test('control characters and line breaks never reach the list or the line under the prompt', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      expect(await send($, seen, 'todo: pasted \u001b[0m\tred')).toEqual({ drop: 'VeroToDo: added "pasted [0m red"' })
      expect(stored(seen).map(t => t.text)).toEqual(['pasted [0m red'])
    })

    test('a stored text with control characters is drawn clean and can still be removed', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('good'), 't:b': ITEM('bad \u001b[31mred\r', 2) } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['good', 'bad [31mred'])
      await pane.press({ key: 'vero-todo-remove-b' })
      await pane.press({ key: 'vero-todo-yes-b' })
      expect(await items(pane)).toEqual(['good'])
      expect([...seen.kept.keys()]).toEqual(['t:a'])
    })

    test('a huge task is cut; a full list draws 50 and how many more', async ($, on) => {
      const quotes = '"\\'.repeat(400)
      const store = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`t:k${i}`, ITEM(quotes + 'x'.repeat(120_000), i)]))
      const seen = fakeWorld(on, { store })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      const drawn = await items(pane)
      expect(drawn.length).toBe(50)
      expect(drawn.every(t => Array.from(t).length === 500)).toBe(true)
      expect(await texts(pane)).toContain('and 450 more')
      await pane.press({ key: 'vero-todo-remove-k0' })
      await pane.press({ key: 'vero-todo-yes-k0' })
      expect(seen.kept.has('t:k0')).toBe(false)
    })

    test('a full list refuses the next task: a toast, the prompt kept in the box', async ($, on) => {
      const store = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`t:k${i}`, ITEM(`n${i}`, i)]))
      const seen = fakeWorld(on, { store })
      await start($, surface)
      const full = 'VeroToDo: the list is full (500 tasks), so this one was not added. It is still in the prompt box.'
      expect(await send($, seen, 'todo: one more')).toEqual({ drop: full })
      await seen.clock.advance(50)
      expect(seen.toasts).toEqual([full])
      expect(seen.kept.size).toBe(500)
      expect(seen.filled).toEqual([])
      expect(seen.sent).toEqual([])
    })

    test('keys that are not safe ids still draw unique buttons, each acting on its own item', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:bad id': ITEM('one'), 't:item-0': ITEM('two', 2) } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      const keys = await buttons(pane)
      expect(new Set(keys).size).toBe(keys.length)
      expect(keys).toEqual(['vero-todo-done-item-1', 'vero-todo-remove-item-1', 'vero-todo-done-item-0', 'vero-todo-remove-item-0'])
      await pane.press({ key: 'vero-todo-done-item-1' })
      expect(seen.kept.get('t:bad id')).toEqual(ITEM('one'))
      expect(seen.kept.get('d:bad id')).toBe(true)
      expect(seen.kept.get('t:item-0')).toEqual(ITEM('two', 2))
      expect(seen.kept.has('d:item-0')).toBe(false)
    })

    test('the list: open items first, done ones struck through; Done and Undo', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one', 1), 't:b': ITEM('two', 2), 't:c': ITEM('three', 3), 'd:a': true } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['two', 'three', '~one'])
      await pane.press({ key: 'vero-todo-done-b' })
      expect(await items(pane)).toEqual(['three', '~one', '~two'])
      await pane.press({ key: 'vero-todo-done-a' })
      expect(await items(pane)).toEqual(['one', 'three', '~two'])
      expect(seen.kept.get('t:a')).toEqual(ITEM('one', 1))
      expect(seen.kept.has('d:a')).toBe(false)
      expect(seen.kept.get('d:b')).toBe(true)
    })

    test('Remove asks first: Yes removes, No keeps', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one'), 't:b': ITEM('two', 2) } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      await pane.press({ key: 'vero-todo-remove-a' })
      expect(seen.kept.has('t:a')).toBe(true)
      expect(await buttons(pane)).toEqual(['vero-todo-yes-a', 'vero-todo-no-a', 'vero-todo-done-b', 'vero-todo-remove-b'])
      expect(await texts(pane)).toContain('Remove?')
      await pane.press({ key: 'vero-todo-no-a' })
      expect(await buttons(pane)).toEqual(['vero-todo-done-a', 'vero-todo-remove-a', 'vero-todo-done-b', 'vero-todo-remove-b'])
      await pane.press({ key: 'vero-todo-remove-a' })
      await pane.press({ key: 'vero-todo-yes-a' })
      expect(await items(pane)).toEqual(['two'])
      expect([...seen.kept.keys()]).toEqual(['t:b'])
    })

    test('one question at a time; Done, closing, reopening or /clear forgets it', { plugins: [CLOSER] }, async ($, on) => {
      fakeWorld(on, { store: { 't:a': ITEM('one'), 't:b': ITEM('two', 2) } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      const asking = async () => (await buttons(pane)).filter(k => k?.startsWith('vero-todo-yes-'))
      await pane.press({ key: 'vero-todo-remove-a' })
      await pane.press({ key: 'vero-todo-remove-b' })
      expect(await asking()).toEqual(['vero-todo-yes-b'])
      await pane.press({ key: 'vero-todo-done-a' })
      expect(await asking()).toEqual([])
      await pane.press({ key: 'vero-todo-remove-b' })
      await closeList($)
      expect(await asking()).toEqual([])
      await pane.press({ key: 'vero-todo-remove-b' })
      await openList($)
      expect(await asking()).toEqual([])
      await pane.press({ key: 'vero-todo-remove-b' })
      await $.session.end({ reason: 'clear', sessionId: 'S1', resume: { id: 'S1' } })
      expect(await asking()).toEqual([])
    })

    test('two sessions: an add never loses the other\'s, a change touches only its own item', async ($, on) => {
      let once = true
      const seen = fakeWorld(on, {
        store: { 't:a': ITEM('one') },
        meanwhile: kept => {
          if (once) kept.set('t:other', ITEM('from the other window', 5))
          once = false
        },
      })
      await start($, surface)
      await send($, seen, 'todo: mine')
      expect(stored(seen).map(t => t.text).sort()).toEqual(['from the other window', 'mine', 'one'])
      await openList($)
      const pane = await mountPane($, surface)
      seen.kept.set('t:late', ITEM('added after the list was read', 9))
      await pane.press({ key: 'vero-todo-remove-a' })
      await pane.press({ key: 'vero-todo-yes-a' })
      expect(seen.kept.has('t:late')).toBe(true)
      expect(seen.kept.has('t:a')).toBe(false)
    })

    test('Done on a task another window removed: a toast, nothing written back', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      seen.kept.delete('t:a')
      await pane.press({ key: 'vero-todo-done-a' })
      expect(seen.kept.has('t:a')).toBe(false)
      expect(seen.toasts).toEqual(['VeroToDo: that task is no longer on the list.'])
      expect(await items(pane)).toEqual([])
    })

    test('an item that cannot be understood is kept in the store and only left out of the list', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one'), 't:odd': { text: 'no time' } } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['one'])
      await pane.press({ key: 'vero-todo-done-a' })
      await send($, seen, 'todo: two')
      expect(seen.kept.get('t:odd')).toEqual({ text: 'no time' })
    })

    test('only entries read and not understood are counted as unreadable, not keys beyond the read', async ($, on) => {
      const store: Record<string, unknown> = Object.fromEntries(Array.from({ length: 610 }, (_, i) => [`t:k${i}`, ITEM(`n${i}`, i)]))
      store['t:odd'] = { text: 'no time' }
      fakeWorld(on, { store })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      const text = await texts(pane)
      expect(text).toContain('Left out: 1 stored entry VeroToDo cannot read.')
      expect(text).toContain('and 549 more')
    })

    test('an empty list says so', async ($, on) => {
      fakeWorld(on)
      await start($, surface)
      const pane = await mountPane($, surface)
      expect(await texts(pane)).toContain('Nothing to do.')
    })

    test('a session starting with open tasks opens the list without the keys', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one'), 't:b': ITEM('two', 2), 'd:a': true } })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened).toEqual([{ id: 'vero-todo', focus: undefined }])
      expect(seen.toasts).toEqual([])
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['two', '~one'])
    })

    for (const [what, store] of [
      ['an empty list', {}],
      ['a list of done tasks only', { 't:a': ITEM('one'), 't:b': ITEM('two', 2), 'd:a': true, 'd:b': true }],
    ] as const) {
      test(`${what} opens nothing at start`, async ($, on) => {
        const seen = fakeWorld(on, { store })
        await start($, surface)
        await seen.clock.settle()
        expect(seen.opened).toEqual([])
        expect(seen.toasts).toEqual([])
      })
    }

    test('a session with nobody at the prompt opens nothing at start', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      await seen.clock.settle()
      expect(seen.opened).toEqual([])
    })

    test('a list not drawn at the very start is opened again a moment later: no toast', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') }, unplaced: 1 })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
      await seen.clock.advance(1500)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(2)
      expect(seen.toasts).toEqual([])
    })

    test('a list that cannot open by itself: one toast with the count, the way to see it and the reason', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one'), 't:b': ITEM('two', 2) }, unplaced: 9, unplacedWhy: 'no surface places panes' })
      await start($, surface)
      await seen.clock.advance(1500)
      await seen.clock.settle()
      expect(seen.toasts).toEqual(['VeroToDo: 2 open tasks - type ## to see them (the list did not open by itself: no surface places panes).'])
      // said once: a surface attaching afterwards opens nothing more
      await ($.session as unknown as { attach: (e: { surface: Surface; clientId: string }) => Promise<unknown> }).attach({ surface, clientId: 'c1' })
      await seen.clock.advance(1500)
      await seen.clock.settle()
      expect(seen.toasts.length).toBe(1)
    })

    test('nobody at the prompt at start, then a surface attaches: the list opens for it', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      await seen.clock.settle()
      expect(seen.opened).toEqual([])
      await ($.session as unknown as { attach: (e: { surface: Surface; clientId: string }) => Promise<unknown> }).attach({ surface, clientId: 'c1' })
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
      expect(seen.toasts).toEqual([])
      // once: a second surface opens nothing more
      await ($.session as unknown as { attach: (e: { surface: Surface; clientId: string }) => Promise<unknown> }).attach({ surface, clientId: 'c2' })
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
    })

    test('a stopped copy opens nothing at start', async ($, on) => {
      const seen = fakeWorld(on, { env: { VERO_TEST_ROOT: FOREIGN }, store: { 't:a': ITEM('one') } })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened).toEqual([])
    })

    test('a slow store that fails at start: the session starts at once, nothing opens, nothing is said', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') }, slowFailingRead: 5000 })
      let isStarted = false
      const started = start($, surface).then(() => {
        isStarted = true
      })
      await seen.clock.settle()
      expect(isStarted).toBe(true)
      await seen.clock.advance(5000)
      await started
      expect(seen.opened).toEqual([])
      expect(seen.toasts).toEqual([])
    })

    test('the list opened at start, then closed, stays closed on later turns and after /clear', { plugins: [CLOSER] }, async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
      await closeList($)
      await $.turn.start({ text: 'next', turnId: 'T2' })
      await $.session.end({ reason: 'clear', sessionId: 'S1', resume: { id: 'S1' } })
      await $.turn.start({ text: 'next', turnId: 'T3' })
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
    })

    test('/clear opens nothing new: the list opened at start is not opened again', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
      await $.session.end({ reason: 'clear', sessionId: 'S1', resume: { id: 'S1' } })
      await $.turn.start({ text: 'next', turnId: 'T2' })
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
    })

    test('a stray "todos" entry is never read or written, and a removed item stays removed', async ($, on) => {
      const old = [{ id: 'a', text: 'one', isDone: false, at: 1 }, { id: 'b', text: 'two', isDone: false, at: 2 }]
      const seen = fakeWorld(on, { store: { todos: old, 't:a': ITEM('one', -2), 't:b': ITEM('two', -1) } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      await pane.press({ key: 'vero-todo-remove-a' })
      await pane.press({ key: 'vero-todo-yes-a' })
      await $.turn.start({ text: 'next', turnId: 'T2' })
      await send($, seen, 'todo: three')
      await seen.clock.settle()
      expect(seen.kept.has('t:a')).toBe(false)
      expect(stored(seen).map(t => t.text)).toEqual(['two', 'three'])
      expect(seen.kept.get('todos')).toEqual(old)
      expect(seen.got).not.toContain('todos')
      expect(seen.toasts).toEqual([])
      expect(await items(pane)).toEqual(['two', 'three'])
    })

    test('a list of 500: a main turn is passed on before the list is read, which is read once', async ($, on) => {
      const store = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`t:k${i}`, ITEM(`n${i}`, i)]))
      const seen = fakeWorld(on, { store, slowGet: 300 })
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      seen.calls = { keys: 0, get: 0, set: 0, delete: 0 }
      let isPassed = false
      const turn = $.turn.start({ text: 'x', turnId: 'T2' }).then(() => (isPassed = true))
      await seen.clock.settle()
      expect(isPassed).toBe(true)
      await seen.clock.advance(300)
      await turn
      expect(seen.calls).toEqual({ keys: 1, get: 500, set: 0, delete: 0 })
    })

    test('an add to a list of 499: answered after counting the keys and one write, the list read once after', async ($, on) => {
      const store = Object.fromEntries(Array.from({ length: 499 }, (_, i) => [`t:k${i}`, ITEM(`n${i}`, i)]))
      const seen = fakeWorld(on, { store, slowGet: 300 })
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      seen.calls = { keys: 0, get: 0, set: 0, delete: 0 }
      let answer: unknown
      void send($, seen, 'todo: x').then(out => (answer = out))
      await seen.clock.settle()
      expect(answer).toEqual({ drop: 'VeroToDo: added "x"' })
      await seen.clock.advance(300)
      expect(seen.calls).toEqual({ keys: 2, get: 500, set: 1, delete: 0 })
      expect(seen.kept.size).toBe(500)
    })

    test('drawing the list calls the store not at all', async ($, on) => {
      const store = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`t:k${i}`, ITEM(`n${i}`, i)]))
      const seen = fakeWorld(on, { store })
      await start($, surface)
      await openList($)
      await seen.clock.settle()
      seen.calls = { keys: 0, get: 0, set: 0, delete: 0 }
      const pane = await mountPane($, surface)
      expect((await items(pane)).length).toBe(50)
      expect(seen.calls).toEqual({ keys: 0, get: 0, set: 0, delete: 0 })
    })

    test('session.start again in the same process (a reload, an option changed) opens nothing, after /clear too', { plugins: [CLOSER] }, async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
      await closeList($)
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
      await $.session.end({ reason: 'clear', sessionId: 'S1', resume: { id: 'S1' } })
      await start($, surface)
      await seen.clock.settle()
      expect(seen.opened.length).toBe(1)
    })

    test('a subagent\'s turn leaves "Remove?" alone; a main turn forgets it', async ($, on) => {
      fakeWorld(on, { store: { 't:a': ITEM('one') } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      const asking = async () => (await buttons(pane)).filter(k => k?.startsWith('vero-todo-yes-'))
      await pane.press({ key: 'vero-todo-remove-a' })
      await $.turn.start({ text: '', turnId: 'T2', agentId: 'A1' })
      expect(await asking()).toEqual(['vero-todo-yes-a'])
      await $.turn.start({ text: 'next', turnId: 'T3' })
      expect(await asking()).toEqual([])
    })

    test('a box holding the prompt with a collapsed paste is emptied', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      await send($, seen, 'todo: fix the line that was pasted', COMPOSER, {}, { shown: 'todo: fix [Pasted text #1]' })
      expect(seen.box).toBe('todo: fix [Pasted text #1]')
      await seen.clock.advance(50)
      expect(seen.filled).toEqual([''])
      expect(seen.box).toBe('')
      expect(seen.toasts).toEqual([])
    })

    test('every key the list draws starts with the plugin\'s key', async ($, on) => {
      fakeWorld(on, { store: { 't:a': ITEM('one'), 't:b': ITEM('two', 2), 'd:b': true } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      await pane.press({ key: 'vero-todo-remove-a' })
      const keys = [...(await pane.findAll({ type: 'Box' })), ...(await pane.findAll({ type: 'Button' }))].flatMap(n => (n.key ? [n.key] : []))
      expect(keys.length).toBe(6)
      expect(keys.filter(k => !k.startsWith('vero-todo-'))).toEqual([])
    })

    test('todo-session: adds the comment with a link to this session, nothing sent', async ($, on) => {
      const seen = fakeWorld(on)
      await start($, surface)
      expect(await send($, seen, 'todo-session: check the retry logic')).toEqual({ drop: 'VeroToDo: added "check the retry logic" with a link to this session' })
      expect(await send($, seen, 'todo: session: second')).toEqual({ drop: 'VeroToDo: added "second" with a link to this session' })
      expect(seen.sent).toEqual([])
      expect([...seen.kept.values()].map(v => (v as { session: unknown }).session)).toEqual([
        { id: 'S1', root: '/repo' },
        { id: 'S1', root: '/repo' },
      ])
    })

    test('a session that cannot be read: not added, a toast, the prompt kept in the box', async ($, on) => {
      const seen = fakeWorld(on, { failSessionId: true })
      await start($, surface)
      const noSession = 'VeroToDo could not read this session, so the task was not added. It is still in the prompt box.'
      expect(await send($, seen, 'todo-session: x')).toEqual({ drop: noSession })
      expect(seen.toasts).toEqual([noSession])
      expect(seen.box).toBe('todo-session: x')
      expect(seen.kept.size).toBe(0)
    })

    test('linked items: under a line after the plain ones, only this project\'s; this session has no Open', async ($, on) => {
      const link = (id: string, root = '/repo') => ({ id, root })
      fakeWorld(on, {
        store: {
          't:s1': { ...ITEM('here', 1), session: link('S1') },
          't:a': ITEM('plain', 2),
          't:s2': { ...ITEM('earlier work', 3), session: link('S2') },
          't:s3': { ...ITEM('another project', 4), session: link('S3', '/other') },
        },
      })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['plain', 'here', 'earlier work'])
      const text = await texts(pane)
      expect(text.indexOf('── Sessions in this project ──')).toBeGreaterThan(text.indexOf('plain'))
      expect(text).toContain('this session')
      expect(text).toContain('/resume S2')
      expect(await buttons(pane)).toEqual([
        'vero-todo-done-a', 'vero-todo-remove-a',
        'vero-todo-done-s1', 'vero-todo-remove-s1',
        'vero-todo-open-s2', 'vero-todo-done-s2', 'vero-todo-remove-s2',
      ])
    })

    test('Open asks for the linked session; a refusal says why', async ($, on) => {
      const seen = fakeWorld(on, { skipLoad: 'no such session', store: { 't:s2': { ...ITEM('earlier work'), session: { id: 'S2', root: '/repo' } } } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      await pane.press({ key: 'vero-todo-open-s2' })
      expect(seen.loaded).toEqual(['S2'])
      expect(seen.toasts).toEqual(['VeroToDo could not open that session: no such session.'])
      expect(seen.box).toBe('')
    })

    test('Open where the engine cannot switch now: /resume <id> put into an empty box, or named', async ($, on) => {
      const seen = fakeWorld(on, { cannotLoad: true, store: { 't:s2': { ...ITEM('earlier work'), session: { id: 'S2', root: '/repo' } } } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      await pane.press({ key: 'vero-todo-open-s2' })
      expect(seen.box).toBe('/resume S2')
      expect(seen.toasts).toEqual(['VeroToDo cannot switch sessions right now: press Enter to run /resume S2.'])
      seen.box = 'a draft'
      await pane.press({ key: 'vero-todo-open-s2' })
      expect(seen.box).toBe('a draft')
      expect(seen.toasts.at(-1)).toBe('VeroToDo cannot switch sessions right now: run /resume S2.')
    })

    test('a pane that cannot be drawn: one dim line, never a blank pane', async ($, on) => {
      fakeWorld(on, { store: { 't:a': ITEM('one') } })
      // a value that is no list, as a broken read would leave
      on('state.get', ($, e, next) => (e.key === 'todos' ? { value: { value: 'broken', version: 1 } } : next(e)))
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      const pane = await mountPane($, surface)
      expect(await texts(pane)).toEqual(['VeroToDo could not read the list.'])
    })

    // Two windows: this one presses, the other's calls (as its Done, Undo or Remove makes
    // them) land before any of this one's store calls, in every order.
    const OTHER = {
      remove: [(kept: Map<string, unknown>) => kept.delete('t:a'), (kept: Map<string, unknown>) => kept.delete('d:a')],
      // Done and Undo read the item first and write its flag only while it is there
      done: [(kept: Map<string, unknown>) => (seenItem = kept.has('t:a')), (kept: Map<string, unknown>) => seenItem && kept.set('d:a', true)],
      undo: [(kept: Map<string, unknown>) => (seenItem = kept.has('t:a')), (kept: Map<string, unknown>) => seenItem && kept.delete('d:a')],
    }
    let seenItem = false
    // every placing of the other window's two calls among slots 0..2: before this one's
    // first, second call, or after both (before the list is read again)
    const SLOTS = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const
    async function race($: T, on: Parameters<TestBody>[1], store: Record<string, unknown>, other: readonly ((kept: Map<string, unknown>) => unknown)[], at: readonly [number, number], press: string) {
      let calls = -1
      const seen = fakeWorld(on, {
        store,
        before: kept => {
          if (calls < 0) return
          other.forEach((call, i) => at[i] === calls && call(kept))
          calls++
        },
      })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      await seen.clock.settle()
      calls = 0
      if (press.startsWith('vero-todo-yes-')) await pane.press({ key: 'vero-todo-remove-a' })
      await pane.press({ key: press })
      await seen.clock.settle()
      return { seen, pane }
    }

    for (const at of SLOTS) {
      test(`Done here, Remove in another window (its calls at ${at}): the task stays removed, no flag left`, async ($, on) => {
        const { seen, pane } = await race($, on, { 't:a': ITEM('one') }, OTHER.remove, at, 'vero-todo-done-a')
        expect([...seen.kept.keys()]).toEqual([])
        expect(await items(pane)).toEqual([])
      })

      test(`Remove here, Done in another window (its calls at ${at}): the task stays removed, no flag left`, async ($, on) => {
        const { seen, pane } = await race($, on, { 't:a': ITEM('one') }, OTHER.done, at, 'vero-todo-yes-a')
        expect([...seen.kept.keys()]).toEqual([])
        expect(await items(pane)).toEqual([])
      })

      test(`Done here, Undo in another window (its calls at ${at}): the task kept, the later write wins`, async ($, on) => {
        const { seen, pane } = await race($, on, { 't:a': ITEM('one') }, OTHER.undo, at, 'vero-todo-done-a')
        expect(seen.kept.get('t:a')).toEqual(ITEM('one'))
        // this window writes its flag at its second call (slot 1): the other's delete wins only after it
        const isDone = at[1] < 2
        expect(seen.kept.has('d:a')).toBe(isDone)
        expect(await items(pane)).toEqual([isDone ? '~one' : 'one'])
      })

      test(`Done here, Done in another window (its calls at ${at}): the task kept, done`, async ($, on) => {
        const { seen, pane } = await race($, on, { 't:a': ITEM('one') }, OTHER.done, at, 'vero-todo-done-a')
        expect(seen.kept.get('t:a')).toEqual(ITEM('one'))
        expect(seen.kept.get('d:a')).toBe(true)
        expect(await items(pane)).toEqual(['~one'])
      })
    }

    test('Remove deletes the done flag with the task, before the list is read again', async ($, on) => {
      let atRead: string[] | undefined
      let isArmed = false
      const seen = fakeWorld(on, {
        store: { 't:a': ITEM('one'), 'd:a': true },
        meanwhile: kept => {
          if (isArmed && atRead === undefined) atRead = [...kept.keys()]
        },
      })
      await start($, surface)
      await openList($)
      await seen.clock.settle()
      const pane = await mountPane($, surface)
      await pane.press({ key: 'vero-todo-remove-a' })
      isArmed = true
      await pane.press({ key: 'vero-todo-yes-a' })
      expect(atRead).toEqual([])
      expect(seen.calls.delete).toBe(2)
    })

    test('a done flag whose task is gone is never drawn and is removed, alone, when the list is read', async ($, on) => {
      const seen = fakeWorld(on, { store: { 'd:gone': true, 't:a': ITEM('one'), 'd:a': true, other: 1 } })
      await start($, surface)
      await openList($)
      await seen.clock.settle()
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['~one'])
      expect([...seen.kept.keys()]).toEqual(['t:a', 'd:a', 'other'])
    })

    test('a task kept with isDone in its own value is read as done, and written without it on its next change', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': { text: 'one', isDone: true, at: 1 }, 't:b': { text: 'two', isDone: false, at: 2 } } })
      await start($, surface)
      await openList($)
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['two', '~one'])
      await pane.press({ key: 'vero-todo-done-a' })
      expect(seen.kept.get('t:a')).toEqual(ITEM('one'))
      expect(seen.kept.has('d:a')).toBe(false)
      expect(await items(pane)).toEqual(['one', 'two'])
      await pane.press({ key: 'vero-todo-done-b' })
      expect(seen.kept.get('d:b')).toBe(true)
      expect(await items(pane)).toEqual(['one', '~two'])
    })

    test('entries that are no tasks never fill the list: they are counted out, and said', async ($, on) => {
      const store = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`t:k${i}`, { text: `broken ${i}` }]))
      const seen = fakeWorld(on, { store })
      await start($, surface)
      expect(await send($, seen, 'todo: real')).toEqual({ drop: 'VeroToDo: added "real"' })
      await seen.clock.settle()
      await openList($)
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['real'])
      expect(await texts(pane)).toContain('Left out: 500 stored entries VeroToDo cannot read.')
      expect(seen.toasts).toEqual([])
    })

    test('a store of thousands of keys: one read gets at most 600, the newest', async ($, on) => {
      const store: Record<string, unknown> = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`t:k${i}`, { text: `broken ${i}` }]))
      store['t:new'] = ITEM('newest', 5)
      const seen = fakeWorld(on, { store })
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      seen.calls = { keys: 0, get: 0, set: 0, delete: 0 }
      await openList($)
      expect(seen.calls).toEqual({ keys: 1, get: 600, set: 0, delete: 0 })
      const pane = await mountPane($, surface)
      expect(await items(pane)).toEqual(['newest'])
    })

    test('reads of the list never overlap: one runs, one waits, the rest join it', async ($, on) => {
      const seen = fakeWorld(on, { store: { 't:a': ITEM('one'), 't:b': ITEM('two', 2) }, slowGet: 300 })
      await $.session.start({ cwd: '/repo', surface, isInteractive: false })
      seen.calls = { keys: 0, get: 0, set: 0, delete: 0 }
      for (const turnId of ['T2', 'T3', 'T4', 'T5']) await $.turn.start({ text: 'x', turnId })
      await seen.clock.settle()
      expect(seen.calls.keys).toBe(1)
      await seen.clock.advance(300)
      await seen.clock.settle()
      expect(seen.calls.keys).toBe(2)
      await seen.clock.advance(300)
      await seen.clock.settle()
      expect(seen.calls).toEqual({ keys: 2, get: 4, set: 0, delete: 0 })
    })

    test('a session.start or turn.start whose own work fails is still passed on', async ($, on) => {
      fakeWorld(on)
      let isBroken = true
      on('state.get', ($, e, next) => {
        if (isBroken && e.key === 'view') throw new Error('no state')
        return next(e)
      })
      expect(await start($, surface)).toEqual({ cwd: '/repo' })
      expect(await $.turn.start({ text: 'x', turnId: 'T2' })).toEqual({ turnId: 'T1' })
      isBroken = false
    })

    test('a stopped copy: todo: goes to Claude, ## is typed as usual', async ($, on) => {
      const seen = fakeWorld(on, { env: { VERO_TEST_ROOT: FOREIGN } })
      await start($, surface)
      await send($, seen, 'todo: x')
      expect(seen.sent).toEqual(['todo: x'])
      expect(await typeAt($, '#', 1)).toEqual({ text: '##', cursor: 2 })
      await seen.clock.advance(50)
      expect(seen.opened).toEqual([])
    })

    test('a pane left open in a stopped copy: one dim line saying it is paused', async ($, on) => {
      const world: World = {}
      const seen = fakeWorld(on, world)
      await start($, surface)
      const pane = await mountPane($, surface)
      expect(await texts(pane)).toContain('Nothing to do.')
      world.env = { VERO_TEST_ROOT: FOREIGN }
      await seen.clock.advance(10_000)
      await $.turn.start({ text: 'next', turnId: 'T2' })
      const lines = await pane.findAll({ type: 'Text' })
      expect(lines.map(one => one.text)).toEqual(['VeroToDo is paused: see the band above the prompt.'])
      expect(lines[0]?.props.dimColor).toBe(true)
    })
  })
}
