import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect } from 'react'
import type { Awareness } from 'y-protocols/awareness'
import { toast } from '../ui/toast'
import { open } from '../editor/actions'
import { getModel, hold, markSaved, onDocEvent, openDocs, release, save, unhold } from '../editor/models'
import { activeTab, isDocOpen } from '../editor/tabs'
import { errorText } from '../errors'
import { monaco } from '../monaco/setup'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { useRemoteFs } from '../workspaceFs'
import { cursorOf, rangeOf, type TextModel, undoOf } from './doc'
import { join, type Guest } from './guest'
import { type Host, type Models, type Signaling, startHost } from './host'
import { accept, dial } from './peer'
import { useShare } from './state'

const api = () => window.meicode
let host: Host | null = null
let guest: Guest | null = null
let awareness: Awareness | null = null
let cleanup: (() => void)[] = []

/** Listens from the start, so what the server says before the session object exists is not lost. */
function buffered(): Signaling & { dispose(): void } {
  let listener: ((m: unknown) => void) | null = null
  const held: unknown[] = []
  const stop = api().liveshare.onMessage((m) => (listener ? listener(m) : held.push(m)))
  return {
    send: (m) => api().liveshare.send(m),
    onMessage(cb) {
      listener = cb
      // Later, so the session's own setup is finished when the first message comes.
      queueMicrotask(() => held.splice(0).forEach(cb))
      return () => void (listener = null)
    },
    dispose: stop
  }
}

/** The host's editor, as the host side of LiveShare sees it. */
export const hostModels: Models = {
  async get(path) {
    hold(path)
    try {
      const model = await getModel(path)
      if (typeof model === 'string') unhold(path)
      return model as TextModel | 'binary' | 'tooLarge'
    } catch (e) {
      unhold(path)
      throw e
    }
  },
  async save(path) {
    // A file the host deleted or renamed must not come back because a guest pressed Save.
    if (!openDocs().some((d) => d.doc === path)) throw new Error('That file is no longer open on the host.')
    await api().fs.read(path).catch(() => {
      throw new Error('That file is no longer on the host.')
    })
    return save(path)
  },
  drop(path) {
    unhold(path)
    if (!isDocOpen(useStore.getState().editor, path)) release(path)
  }
}

function track(aw: Awareness, color: number, name: string): void {
  awareness = aw
  aw.setLocalState({ user: { name, color }, file: null, line: null, cursor: null })
  const refresh = () =>
    useShare.setState({
      who: [...aw.getStates()].flatMap(([clientId, s]) =>
        s['user'] ? [{ clientId, name: String(s['user'].name), color: Number(s['user'].color) % 8, file: s['file'] ?? null, line: s['line'] ?? null, self: clientId === aw.clientID }] : []
      )
    })
  aw.on('change', refresh)
  refresh()
  cleanup.push(() => aw.off('change', refresh))
}

export async function startSharing(): Promise<void> {
  const s = useShare.getState()
  const root = useStore.getState().root
  if (s.role || s.busy || !root) return
  useShare.setState({ busy: true, error: null })
  const signaling = buffered()
  try {
    const { name } = await api().liveshare.state()
    const code = await api().liveshare.share()
    host = startHost({
      signaling,
      fs: api().fs,
      check: api().liveshare.check,
      models: hostModels,
      accept,
      approve: async (who) =>
        (await api().workspace.ask(`${who} wants to join your LiveShare session.\n\nAnyone you allow can read and edit every file in this folder except .git. Allow?`, ['Allow', 'Cancel'])) === 0,
      name,
      folder: root.slice(root.lastIndexOf('\\') + 1)
    })
    cleanup.push(signaling.dispose, host.onPeople(() => void 0))
    track(host.awareness, 0, name)
    useShare.setState({ role: 'host', code, busy: false })
  } catch (e) {
    signaling.dispose()
    useShare.setState({ busy: false, error: errorText(e) })
  }
}

export async function joinSession(code: string): Promise<void> {
  useShare.setState({ role: 'guest', busy: true, error: null, ended: null })
  useStore.setState({ sideView: 'share', lastSideView: 'share', panelOpen: false, rightOpen: false })
  const signaling = buffered()
  try {
    const { name } = await api().liveshare.state()
    await api().liveshare.open(code)
    const joined = (guest = await join({ signaling, name, dial }))
    useRemoteFs(joined.fs)
    cleanup.push(
      signaling.dispose,
      onDocEvent((e) => {
        if (e.type === 'open' && joined.textOf(e.doc)) {
          joined.attach(e.doc, e.model as unknown as TextModel)
          markSaved(e.doc)
        } else if (e.type === 'close') joined.detach(e.doc)
      }),
      joined.onEnd((why) => {
        useShare.setState({ ended: why, following: null })
        toast(why)
      })
    )
    track(joined.awareness, joined.color, name)
    useShare.setState({ busy: false, hostName: joined.host.name, folder: joined.host.folder })
    useStore.setState({ sideView: 'explorer', lastSideView: 'explorer' })
  } catch (e) {
    signaling.dispose()
    useShare.setState({ busy: false, error: errorText(e) })
  }
}

/** Stops sharing or leaves the session. */
export async function leave(): Promise<void> {
  host?.stop()
  guest?.leave()
  host = guest = awareness = null
  cleanup.splice(0).forEach((c) => c())
  await api().liveshare.stop()
  const guestWindow = useShare.getState().role === 'guest'
  useShare.setState({ role: guestWindow ? 'guest' : null, code: null, who: [], following: null, error: null, busy: false })
}

/** Opens a window that joins the session. */
export const joinInNewWindow = (typed: string): Promise<void> =>
  api().liveshare.join(typed).catch((e: unknown) => void toast(errorText(e)))

export function askForCode(): void {
  pick('LiveShare code', [], '', (typed) => ({ label: `Join ${typed.trim().toUpperCase()}`, run: () => void joinInNewWindow(typed) }))
}

export function connectShare(): () => void {
  void api().liveshare.state().then(({ join: code }) => code && void joinSession(code))
  // Picking a tab yourself stops following.
  let programmatic = false
  let last = ''
  const stopTabs = useStore.subscribe((s, prev) => {
    const [a, b] = [activeTab(s.editor), activeTab(prev.editor)]
    if (!programmatic && a?.kind === 'file' && (b?.kind !== 'file' || a.path !== b.path) && useShare.getState().following !== null) useShare.setState({ following: null })
  })
  const stopWho = useShare.subscribe((s) => {
    const target = s.following === null ? undefined : s.who.find((w) => w.clientId === s.following)
    if (!target?.file) return
    const key = `${target.file}:${Math.round((target.line ?? 1) / 15)}`
    if (key === last) return
    last = key
    programmatic = true
    open({ kind: 'file', path: target.file }, { line: (target.line ?? 1) + 8, column: 1 })
    programmatic = false
  })
  return () => {
    stopTabs()
    stopWho()
    void leave()
  }
}

export const follow = (clientId: number | null): void => {
  useShare.setState({ following: clientId })
}

const textOf = (doc: string) => host?.textOf(doc) ?? guest?.textOf(doc) ?? null

/** Undoes or redoes what this person typed in a shared text; false when the text is not shared. */
export function undoShared(doc: string | undefined, redo: boolean): boolean {
  const shared = doc && textOf(doc)
  const manager = shared && undoOf(shared.text)
  if (!manager) return false
  if (redo) manager.redo()
  else manager.undo()
  return true
}

/** Shows where the others are in this file, and tells them where this window is. */
export function useShareCursors(ed: editor.ICodeEditor | undefined, doc: string | undefined): void {
  const role = useShare((s) => s.role)
  const who = useShare((s) => s.who)
  useEffect(() => {
    if (!ed || !doc || !role) return
    const publish = () => {
      const model = ed.getModel()
      const aw = awareness
      if (!aw || !model) return
      const shared = textOf(doc)
      const sel = ed.getSelection()
      aw.setLocalState({
        ...aw.getLocalState(),
        file: doc,
        line: ed.getVisibleRanges()[0]?.startLineNumber ?? 1,
        cursor: shared && sel ? cursorOf(shared.text, model.getOffsetAt(sel.getSelectionStart()), model.getOffsetAt(sel.getPosition())) : null
      })
    }
    publish()
    // Monaco's own undo knows nothing of other people's edits and would damage them; undo only what this person typed.
    const undo = ed.onKeyDown((e) => {
      if (!textOf(doc) || !(e.ctrlKey || e.metaKey) || e.altKey) return
      const redo = e.keyCode === monaco.KeyCode.KeyY || (e.keyCode === monaco.KeyCode.KeyZ && e.shiftKey)
      if (!redo && e.keyCode !== monaco.KeyCode.KeyZ) return
      e.preventDefault()
      e.stopPropagation()
      undoShared(doc, redo)
    })
    const stops = [undo, ed.onDidChangeCursorSelection(publish), ed.onDidScrollChange(publish), ed.onDidChangeModelContent(publish)]
    return () => stops.forEach((s) => s.dispose())
  }, [ed, doc, role])

  useEffect(() => {
    const model = ed?.getModel()
    if (!ed || !doc || !model || !awareness) return
    const collection = ed.createDecorationsCollection()
    const draw = () => {
      const shared = textOf(doc)
      const aw = awareness
      if (!shared || !aw) return collection.clear()
      collection.set(
        who.flatMap((w) => {
          const cursor = aw.getStates().get(w.clientId)?.['cursor']
          const at = !w.self && w.file === doc && cursor ? rangeOf(shared.text, cursor, shared.doc) : null
          if (!at) return []
          const [a, h] = [model.getPositionAt(at.anchor), model.getPositionAt(at.head)]
          return [
            { range: new monaco.Range(a.lineNumber, a.column, h.lineNumber, h.column), options: { className: `ls-sel ls-c${w.color}` } },
            { range: new monaco.Range(h.lineNumber, h.column, h.lineNumber, h.column), options: { after: { content: w.name, inlineClassName: `ls-label ls-c${w.color}` }, showIfCollapsed: true } }
          ]
        })
      )
    }
    draw()
    const change = model.onDidChangeContent(draw)
    return () => {
      change.dispose()
      collection.clear()
    }
  }, [ed, doc, who])
}

