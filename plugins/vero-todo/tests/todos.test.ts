import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_TRIGGER, MAX_DRAWN, MAX_READ, MAX_TEXT, addOf, cleaned, isSentBox, isTooLong, itemKeysOf, itemOf, listOf, sessionAddOf, sessionOf, shownOf, straysOf, trigger, triggerOf } from '../hooks/todos'

// The pure rules, as tables: what ## is, which prompt is a new item, how the stored items
// are read and shown.

describe('trigger', () => {
  const edit = (text: string, cursor: number, inputText = '#') => ({ text, start: cursor, end: cursor, inputText })

  test('the second # in a box holding only the first: the box is left empty', () => {
    expect(trigger(edit('#', 1))).toEqual({ text: '', cursor: 0 })
  })

  test('with anything else in the box it is typed as usual', () => {
    expect(trigger(edit('', 0))).toBe(undefined)
    expect(trigger(edit('note #', 6))).toBe(undefined)
    expect(trigger(edit('a#', 2))).toBe(undefined)
    expect(trigger(edit('#draft', 1))).toBe(undefined)
    expect(trigger(edit('##', 2))).toBe(undefined)
    expect(trigger(edit('#', 1, 'x'))).toBe(undefined)
    expect(trigger({ text: '#', start: 0, end: 1, inputText: '#' })).toBe(undefined)
  })

  test('the whole trigger in one edit is typed as usual: a paste looks the same as a burst of keys', () => {
    expect(trigger(edit('', 0, '##'))).toBe(undefined)
    expect(trigger(edit('', 0, '++'), '++')).toBe(undefined)
  })

  test('the option: two to four punctuation characters, never @@, ~~, // or --', () => {
    expect(triggerOf('++')).toBe('++')
    expect(triggerOf(' %%% ')).toBe('%%%')
    expect(triggerOf('!?!?')).toBe('!?!?')
    for (const bad of ['+', '+++++', 'ab', 'todo', '#a', '@@', '~~', '@@@', '#~~', '//', '--', '+//', '---', '!--!', '# #', '§§', 7, undefined]) {
      expect(triggerOf(bad)).toBe(DEFAULT_TRIGGER)
    }
    expect(trigger(edit('+', 1, '+'), '++')).toEqual({ text: '', cursor: 0 })
    expect(trigger(edit('%%', 2, '%'), '%%%')).toEqual({ text: '', cursor: 0 })
  })
})

describe('which prompt is a new item', () => {
  test('todo: or #todo: as its very first characters, any case, one line', () => {
    expect(addOf('todo: send email for managers')).toBe('send email for managers')
    expect(addOf('#todo: order new book')).toBe('order new book')
    expect(addOf('TODO:call Ann  ')).toBe('call Ann')
    expect(addOf('Todo:\tx')).toBe('x')
    expect(addOf('#ToDo: x')).toBe('x')
  })

  test('any horizontal white space after the prefix, not only a space or a tab', () => {
    for (const space of ['\u00a0', '\u3000', '\u2009']) {
      expect([space, addOf(`todo:${space}buy milk`)]).toEqual([space, 'buy milk'])
      expect([space, addOf(`#todo:${space}${space}buy milk`)]).toEqual([space, 'buy milk'])
    }
    expect(addOf('todo:\u00a0\nbuy milk')).toBe(undefined)
    expect(addOf('todo:\u3000\u2028buy milk')).toBe(undefined)
  })

  test('white space at either end is set aside first: the same prompt raw or trimmed', () => {
    for (const text of ['  todo: x', '\ttodo: x', '\n\ntodo: x', 'todo: x\n', 'todo: x\r', 'todo: x\n\n', ' #todo: x \r\n']) {
      expect([text, addOf(text), addOf(text.trim())]).toEqual([text, 'x', 'x'])
    }
  })

  test('the task is not cut: one over the limit is told apart', () => {
    expect(addOf('todo: ' + 'x'.repeat(MAX_TEXT + 1))).toBe('x'.repeat(MAX_TEXT + 1))
    expect(isTooLong('x'.repeat(MAX_TEXT + 1))).toBe(true)
    expect(isTooLong('x'.repeat(MAX_TEXT))).toBe(false)
    expect(isTooLong('😀'.repeat(MAX_TEXT))).toBe(false)
  })

  test('anything else goes to Claude', () => {
    expect(addOf('todo:')).toBe(undefined)
    expect(addOf('todo:   ')).toBe(undefined)
    expect(addOf('Todo: two\nlines')).toBe(undefined)
    expect(addOf('  todo: two\r\nlines  ')).toBe(undefined)
    expect(addOf('todo: two\u2028lines')).toBe(undefined)
    expect(addOf('todo:\nplease explain this stack trace')).toBe(undefined)
    expect(addOf('## todo: x')).toBe(undefined)
    expect(addOf('what is left todo: nothing')).toBe(undefined)
    expect(addOf('todos: x')).toBe(undefined)
    expect(addOf('fix the bug')).toBe(undefined)
  })

  test('the task is cleaned: no control characters, one space between words', () => {
    expect(addOf('todo: pasted \u001b[0m  red\tdone')).toBe('pasted [0m red done')
    expect(addOf('todo: \u001b\u0007')).toBe(undefined)
  })
})

describe('which prompt is an item linked to this session', () => {
  test('todo-session: or todo: session:, each also with #, any case, one line', () => {
    expect(sessionAddOf('todo-session: check the retry logic')).toBe('check the retry logic')
    expect(sessionAddOf('#Todo-Session:x')).toBe('x')
    expect(sessionAddOf('todo: session: x')).toBe('x')
    expect(sessionAddOf('  TODO:session:\tx  ')).toBe('x')
    expect(sessionAddOf('#todo:  Session:  x')).toBe('x')
  })

  test('anything else is no linked item', () => {
    for (const text of ['todo-session:', 'todo: session:  ', 'todo: x', 'todo: sessions: x', 'todo-sessions: x', 'todo -session: x', 'todo-session: two\nlines', 'see todo-session: x']) {
      expect([text, sessionAddOf(text)]).toEqual([text, undefined])
    }
  })

  test('a link: a plain id and a project root', () => {
    expect(sessionOf({ id: '0f1e-2d3c', root: '/repo' })).toEqual({ id: '0f1e-2d3c', root: '/repo' })
    for (const bad of [undefined, null, [], { id: 'a b', root: '/repo' }, { id: 'a;rm', root: '/repo' }, { id: '', root: '/repo' }, { id: 'a', root: '' }, { id: 'a', root: 1 }, { root: '/repo' }]) {
      expect(sessionOf(bad)).toBe(undefined)
    }
  })
})

describe('a task as the list keeps and draws it', () => {
  test('control characters, DEL and line breaks are single spaces', () => {
    expect(cleaned('a\u0000b\u001fc\u007fd\u0085e\u009ff\r\ng\u2028h')).toBe('a b c d e f g h')
    expect(cleaned('  bad \u001b[31mred\r  ')).toBe('bad [31mred')
  })

  test('format characters are spaces, but the zero-width joiner and variation selectors stay', () => {
    for (const [text, want] of [
      ['pay \u202ebill\u202c now', 'pay bill now'],
      ['a\u200bb', 'a b'],
      ['\u2066x\u2069', 'x'],
      ['\ufeffstart', 'start'],
      ['soft\u00adhyphen', 'soft hyphen'],
      ['\u200e\u200f', ''],
      ['👩\u200d💻 family 👨\u200d👩\u200d👧', '👩\u200d💻 family 👨\u200d👩\u200d👧'],
      ['❤\ufe0f and ☺\ufe0e', '❤\ufe0f and ☺\ufe0e'],
      ['1\ufe0f\u20e3', '1\ufe0f\u20e3'],
    ]) {
      expect(cleaned(text!)).toBe(want!)
    }
  })

  test(`at most ${MAX_TEXT} characters, never cut inside one`, () => {
    expect(cleaned('x'.repeat(120_000))).toBe('x'.repeat(MAX_TEXT))
    expect(cleaned('😀'.repeat(MAX_TEXT + 1))).toBe('😀'.repeat(MAX_TEXT))
    expect(cleaned('a' + '😀'.repeat(MAX_TEXT))).toBe('a' + '😀'.repeat(MAX_TEXT - 1))
  })
})

describe('the stored items', () => {
  const item = (text: string, at = 1) => ({ text, at })

  test('an item: text and a time; isDone: true in it (as kept before Done had a key of its own) reads as done', () => {
    expect(itemOf(item('x'))).toEqual({ text: 'x', isDone: false, at: 1 })
    expect(itemOf({ text: 'x', at: 1, more: 1 })).toEqual({ text: 'x', isDone: false, at: 1 })
    expect(itemOf({ text: 'x', isDone: true, at: 1 })).toEqual({ text: 'x', isDone: true, at: 1 })
    expect(itemOf({ text: 'x', isDone: false, at: 1 })).toEqual({ text: 'x', isDone: false, at: 1 })
    for (const bad of [undefined, null, 'x', [item('x')], { text: 'x' }, { text: 1, at: 1 }, { text: 'x', at: Infinity }]) {
      expect(itemOf(bad)).toBe(undefined)
    }
  })

  test('an item linked to a session keeps the link; a link that is none makes no item', () => {
    expect(itemOf({ text: 'x', at: 1, session: { id: 'S1', root: '/repo' } })).toEqual({ text: 'x', isDone: false, at: 1, session: { id: 'S1', root: '/repo' } })
    expect(itemOf({ text: 'x', at: 1, session: { id: 'a b', root: '/repo' } })).toBe(undefined)
    expect(itemOf({ text: 'x', at: 1, session: 'S1' })).toBe(undefined)
  })

  test('shown: plain items first, then this project\'s linked ones; another project\'s are left out', () => {
    const link = (id: string, root: string) => ({ id, root })
    const list = listOf([
      { key: 't:s1', value: { ...item('mine, done', 1), session: link('S1', '/repo') } },
      { key: 't:a', value: item('plain', 2) },
      { key: 't:s2', value: { ...item('mine, open', 3), session: link('S2', '/repo') } },
      { key: 't:s3', value: { ...item('elsewhere', 4), session: link('S3', '/other') } },
      { key: 't:b', value: item('plain, done', 5) },
    ], ['t:s1', 't:a', 't:s2', 't:s3', 't:b', 'd:s1', 'd:b'])
    const view = shownOf(list, 0, '/repo', 'S2')
    expect(view.shown.map(t => t.id)).toEqual(['a', 'b', 's2', 's1'])
    expect([view.open, view.done, view.current]).toEqual([2, 2, 'S2'])
    expect(shownOf(list).shown.map(t => t.id)).toEqual(['a', 'b'])
  })

  test('a huge stored text is cut before it is cleaned, never inside a character', () => {
    expect(itemOf(item('x'.repeat(5_000_000)))!.text.length).toBe(4 * MAX_TEXT)
    expect(itemOf(item('a' + '😀'.repeat(4 * MAX_TEXT)))!.text).toBe('a' + '😀'.repeat(2 * MAX_TEXT - 1))
  })

  test(`one read gets the newest ${MAX_READ} item keys; a done flag without its item is a stray`, () => {
    const keys = ['other', ...Array.from({ length: MAX_READ + 5 }, (_, i) => `t:k${i}`), 'd:k3', 'd:gone', 'd:also-gone']
    expect(itemKeysOf(keys)).toEqual(keys.slice(6, 1 + MAX_READ + 5))
    expect(straysOf(keys, 10)).toEqual(['d:gone', 'd:also-gone'])
    expect(straysOf(keys, 1)).toEqual(['d:gone'])
  })

  test('done while its done key is among the keys', () => {
    const list = listOf([{ key: 't:a', value: item('one') }, { key: 't:b', value: item('two') }], ['t:a', 't:b', 'd:b'])
    expect(list.map(t => [t.id, t.isDone])).toEqual([['a', false], ['b', true]])
  })

  test('read in key order; an unreadable value and a key of another kind are left out', () => {
    const list = listOf([
      { key: 't:a', value: item('one') },
      { key: 't:b', value: { text: 'broken' } },
      { key: 'other', value: item('not an item key') },
      { key: 't:c', value: { text: 'two', isDone: true, at: 1 } },
    ])
    expect(list.map(t => [t.id, t.key, t.text, t.isDone])).toEqual([
      ['a', 't:a', 'one', false],
      ['c', 't:c', 'two', true],
    ])
  })

  test('every drawn id is unique and safe, the store key kept', () => {
    const list = listOf([
      { key: 't:item-2', value: item('a') },
      { key: 't:bad id"x', value: item('b') },
      { key: 't:', value: item('c') },
      { key: 't:' + 'x'.repeat(65), value: item('d') },
    ])
    const ids = list.map(t => t.id)
    expect(new Set(ids).size).toBe(4)
    for (const id of ids) expect(/^[A-Za-z0-9-]+$/.test(id)).toBe(true)
    expect(list.map(t => t.key)).toEqual(['t:item-2', 't:bad id"x', 't:', 't:' + 'x'.repeat(65)])
  })

  test(`shown: open first, then done, each in the order added; at most ${MAX_DRAWN}, texts cleaned`, () => {
    const list = listOf([
      { key: 't:b', value: item('two', 2) },
      { key: 't:a', value: item('one', 1) },
      { key: 't:c', value: item('three\u001b', 3) },
    ], ['t:b', 't:a', 't:c', 'd:b'])
    const view = shownOf(list)
    expect(view.shown.map(t => [t.id, t.text])).toEqual([['a', 'one'], ['c', 'three'], ['b', 'two']])
    expect([view.open, view.done]).toEqual([2, 1])
    const many = listOf(Array.from({ length: 70 }, (_, i) => ({ key: `t:k${i}`, value: item(`n${i}`, i) })))
    expect(shownOf(many).shown.length).toBe(MAX_DRAWN)
    expect(shownOf(many).open).toBe(70)
  })
})

describe('the prompt box after an add', () => {
  test('holds the prompt sent: equal, a collapsed paste standing for its text, white space at the ends aside', () => {
    for (const [box, sent, want] of [
      ['todo: x', 'todo: x', true],
      ['todo: x ', 'todo: x', true],
      ['todo: xy', 'todo: x', false],
      ['', 'todo: x', false],
      ['todo: fix [Pasted text #1]', 'todo: fix the long line someone pasted', true],
      ['todo: [Pasted text #1] and [Pasted text #2]', 'todo: one and two', true],
      ['todo: [Pasted text #1][Pasted text #2]', 'todo: ab', true],
      ['todo: [Pasted text #1][Pasted text #2]', 'todo: a', false],
      ['todo: [Pasted text #3 +2 lines] end', 'todo: a b c end', true],
      ['todo: [...Truncated text #1 +9 lines...]', 'todo: long', true],
      ['todo: fix [Pasted text #1]', 'todo: fix ', false],
      ['todo: fix [Pasted text #1]', 'todo: mend it', false],
      ['todo: [Pasted text #1] tail', 'todo: x tail2', false],
      ['todo: [Pasted text #1] typed after', 'todo: x', false],
    ] as const) {
      expect([box, sent, isSentBox(box, sent)]).toEqual([box, sent, want])
    }
  })
})
