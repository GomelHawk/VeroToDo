// What the plugin draws from, for this session only. Add your own fields below the
// three the source check needs; the engine checks every `$.state` write against this.
export type View = {
  // where this copy was installed from: `home` is VeroPlugins, `dev` a --plugin-dir or
  // test copy, `foreign` any other marketplace - that copy is stopped
  source: { kind: 'home' } | { kind: 'dev' } | { kind: 'foreign'; marketplace: string }
  // an older copy of this plugin still enabled under another marketplace; a home copy
  // beside one is stopped until it is removed
  legacy?: { marketplace: string; scope: 'user' | 'project' | 'local' }
  // the move command waiting for "Replace your draft?" to be answered
  confirmingFill?: string
  // the store key of the item whose Remove waits for "Remove?" to be answered
  asking?: string
  // the list's open at start has run in this process: a later session.start (an enable,
  // a worker respawn, a reload, an option changed) opens nothing
  isStartDone?: boolean
}

// One item of the list: its id in the pane, the store key it is kept under, the task,
// whether it is done, and when it was added (milliseconds since 1970).
export type Todo = {
  id: string
  key: string
  text: string
  isDone: boolean
  at: number
}

// What the pane draws: the items shown (at most 50), how many are open and done in all,
// and how many stored entries are left out as no items.
export type TodoList = {
  shown: Todo[]
  open: number
  done: number
  unreadable: number
}

declare module 'claude-code' {
  interface PluginState {
    'vero-todo': { view: View; todos: TodoList }
  }
}
