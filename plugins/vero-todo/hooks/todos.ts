// The pure rules of VeroToDo: what opens the pane, which prompt is a new item, how the
// stored items are read and in what order they are shown.

import type { Todo, TodoList } from '../types'

export const DEFAULT_TRIGGER = '##'

// The `trigger` option: two to four punctuation characters, never holding VeroInserto's
// `@@` or VeroTorno's `~~`, nor `//` or `--`, which start a path, a link or a flag;
// anything else is the default.
const TRIGGER = /^[!-/:-@[-`{-~]{2,4}$/
export function triggerOf(option: unknown): string {
  if (typeof option !== 'string') return DEFAULT_TRIGGER
  const text = option.trim()
  return TRIGGER.test(text) && !['@@', '~~', '//', '--'].some(s => text.includes(s)) ? text : DEFAULT_TRIGGER
}

// One edit in the prompt box that completes the trigger in a box holding nothing else:
// the box left empty. With anything else in the box the trigger is typed as usual, and
// so is the whole trigger arriving as one edit: the engine gives a paste and a burst of
// keys the same shape, and a pasted `##` stays text.
export function trigger(
  e: { text: string; start: number; end: number; inputText: string },
  what = DEFAULT_TRIGGER,
): { text: string; cursor: number } | undefined {
  const head = what.slice(0, -1)
  if (e.inputText !== what.slice(-1) || e.start !== e.end || e.start !== head.length || e.text !== head) return undefined
  return { text: '', cursor: 0 }
}

// The longest task, in characters; the most items the list holds; the most the pane draws.
export const MAX_TEXT = 500
export const MAX_ITEMS = 500
export const MAX_DRAWN = 50

// A task as the list keeps and draws it: control characters, line breaks and format
// characters (bidi controls, zero-width space) become spaces, all but the zero-width
// joiner, which holds a joined emoji together; runs of spaces one, no space at either
// end (`flat`), then at most MAX_TEXT characters (cut between characters, never inside
// one).
const HIDDEN = /[\p{Cc}\u2028\u2029]|(?!\u200d)\p{Cf}/gu
const flat = (text: string) => text.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim()
export function cleaned(text: string): string {
  const chars = Array.from(flat(text))
  return chars.length <= MAX_TEXT ? chars.join('') : chars.slice(0, MAX_TEXT).join('').trimEnd()
}

// A prompt that is a new item: once white space at either end is set aside, one line,
// `todo:` or `#todo:` as its very first characters, any case, then the task. The task,
// flattened but not cut (a task longer than MAX_TEXT is refused, never cut), or
// undefined for any other prompt; one with a line break inside always goes to Claude.
const ADD = /^#?todo:[^\S\n\r\v\f\u2028\u2029]*(\S.*)$/i
export function addOf(prompt: string): string | undefined {
  const m = prompt.trim().match(ADD)
  const text = m ? flat(m[1]!) : ''
  return text === '' ? undefined : text
}

// Whether a task is longer than MAX_TEXT characters.
export const isTooLong = (text: string) => Array.from(text).length > MAX_TEXT

// Each item is kept under a key of its own, `t:<id>`, as `{ text, at }`; it is done
// while the key `d:<id>` exists, so Done and Undo never write the item's own key.
export const ITEM_PREFIX = 't:'
export const DONE_PREFIX = 'd:'
export const doneKeyOf = (key: string) => DONE_PREFIX + key.slice(ITEM_PREFIX.length)

// The most item keys one read of the list gets, the newest ones: the cap and a margin
// for entries that are no items. A stored text is cut to MAX_STORED UTF-16 units before
// it is cleaned, so a huge one costs no more than a long one.
export const MAX_READ = MAX_ITEMS + 100
const MAX_STORED = 4 * MAX_TEXT

// `isDone` is true only for an item kept as `{ text, isDone: true, at }`, which is read
// as done.
export type Item = { text: string; isDone: boolean; at: number }
export type Entry = { key: string; value: unknown }

// A stored item, or undefined when it is not one.
export function itemOf(value: unknown): Item | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const t = value as Record<string, unknown>
  if (typeof t.text !== 'string' || typeof t.at !== 'number' || !Number.isFinite(t.at)) return undefined
  const cut = t.text.slice(0, MAX_STORED)
  return { text: /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut, isDone: t.isDone === true, at: t.at }
}

// The item keys one read of the list gets: the newest MAX_READ of them.
export const itemKeysOf = (keys: readonly string[]) => keys.filter(k => k.startsWith(ITEM_PREFIX)).slice(-MAX_READ)

// The done keys whose item is gone, at most `limit` of them: never drawn, and removed
// when noticed.
export function straysOf(keys: readonly string[], limit: number): string[] {
  const all = new Set(keys)
  return keys.filter(k => k.startsWith(DONE_PREFIX) && !all.has(ITEM_PREFIX + k.slice(DONE_PREFIX.length))).slice(0, limit)
}

const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/

// An id no item has yet: the one wanted when it is safe and free, else `item-<n>`.
function freeId(wanted: string, taken: Set<string>, n: number): string {
  let id = wanted
  while (!SAFE_ID.test(id) || taken.has(id)) id = `item-${n++}`
  taken.add(id)
  return id
}

// The stored items, in the order the keys were set, each done when its done key is
// among `keys`: each drawn id unique and safe, its store key kept for Done and Remove. A
// value that is not an item is left out (and left in the store).
export function listOf(entries: readonly Entry[], keys: readonly string[] = []): Todo[] {
  const all = new Set(keys)
  const items = entries.flatMap(({ key, value }) => {
    const item = key.startsWith(ITEM_PREFIX) ? itemOf(value) : undefined
    if (item === undefined) return []
    return [{ key, id: key.slice(ITEM_PREFIX.length), ...item, isDone: item.isDone || all.has(doneKeyOf(key)) }]
  })
  const safe = new Set(items.map(t => t.id).filter(id => SAFE_ID.test(id)))
  const taken = new Set(safe)
  return items.map((t, i) => (safe.has(t.id) ? t : { ...t, id: freeId(t.id, taken, i) }))
}

// What the pane shows: open items first, then done ones, each in the order added; at
// most MAX_DRAWN of them, every text cleaned; and how many stored entries are left out.
export function shownOf(list: readonly Todo[], unreadable = 0): TodoList {
  const byAt = [...list].sort((a, b) => a.at - b.at)
  const ordered = [...byAt.filter(t => !t.isDone), ...byAt.filter(t => t.isDone)]
  const open = list.filter(t => !t.isDone).length
  return {
    shown: ordered.slice(0, MAX_DRAWN).map(t => ({ ...t, text: cleaned(t.text) })),
    open,
    done: list.length - open,
    unreadable,
  }
}

// A paste the prompt box shows collapsed, standing for text the sent prompt holds.
const PASTE = /\[Pasted text #\d+(?: \+\d+ lines)?\]|\[\.\.\.Truncated text #\d+ \+\d+ lines\.\.\.\]/
// Whether the prompt box still holds the prompt sent: the box keeps a collapsed paste as
// its placeholder where the prompt sent holds the pasted text, so each placeholder
// stands for at least one character there; white space at either end aside.
export function isSentBox(box: string, sent: string): boolean {
  const parts = box.trim().split(PASTE)
  const text = sent.trim()
  if (parts.length === 1) return parts[0] === text
  const first = parts[0]!
  const last = parts.at(-1)!
  if (!text.startsWith(first) || !text.endsWith(last)) return false
  let at = first.length
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, at + 1)
    if (found < 0) return false
    at = found + part.length
  }
  return text.length - last.length > at
}
