import { activeEditor } from '../editor/CodeView'
import { docFor } from '../editor/models'
import { undoShared } from '../liveshare/share'

const IN_MENU = '[role=menubar], [role=menubar] *, [role=menu], [role=menu] *, .palette, .palette *'
let last: HTMLElement | null = null
let returning = false

/** Where the keyboard was before a menu took it. */
export function trackFocus(): () => void {
  const stop = new AbortController()
  const { signal } = stop
  window.addEventListener('focusin', ({ target }) => {
    if (!(target instanceof HTMLElement)) return
    if (!target.matches(IN_MENU)) last = target
    // A closing menu gives the keyboard to its button; it belongs to what the user was working in.
    else if (returning && !target.closest('.palette') && last?.isConnected) last.focus()
  }, { signal })
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => (returning = false), { capture: true, signal })
  return () => stop.abort()
}

/** Runs what was picked in a menu, with the keyboard back where it was. */
export function fromMenu(run: () => void): void {
  returning = true
  if (last?.isConnected) last.focus()
  run()
}

const isText = (el: HTMLElement | null) => !!el?.isConnected && el.matches('input, textarea, [contenteditable], .monaco-editor *')

/** Gives the keyboard back, even while the palette is closing, and then acts on it. */
async function inPlace(run: () => void): Promise<void> {
  for (let i = 0; i < 20; i++) {
    if (isText(last)) last!.focus()
    else activeEditor()?.focus()
    if (!document.activeElement?.matches(IN_MENU)) return run()
    await new Promise((done) => setTimeout(done, 16))
  }
}

export function edit(action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste'): void {
  // Text marked on a page, such as an answer of the AI.
  if (action === 'copy' && !isText(last) && String(window.getSelection())) return void window.meicode.window.edit('copy')
  void inPlace(() => {
    const ed = activeEditor()
    // Monaco keeps its own history, and a text shared in LiveShare another one.
    if (ed?.hasTextFocus() && (action === 'undo' || action === 'redo')) {
      if (!undoShared(docFor(ed.getModel()!.uri), action === 'redo')) ed.trigger('menu', action, null)
    }
    else void window.meicode.window.edit(action)
  })
}

export function find(replace: boolean): void {
  const ed = activeEditor()
  if (!ed) return
  last = null
  void inPlace(() => void ed.getAction(replace ? 'editor.action.startFindReplaceAction' : 'actions.find')?.run())
}
