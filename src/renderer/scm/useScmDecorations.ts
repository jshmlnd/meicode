import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect } from 'react'
import type { BlameLine } from '../../shared/api'
import { isDirty, savedVersion } from '../editor/models'
import { SETTINGS_DOC } from '../editor/tabs'
import { monaco } from '../monaco/setup'
import { useStore } from '../store'
import { blameText, savedLine } from './blame'
import { lineChanges } from './gutter'
import { type Hunk, hunksBetween } from './hunks'

const LF = 1 // monaco EndOfLinePreference.LF

/** Change bars beside the line numbers, and who last changed the cursor's line. */
export function useScmDecorations(ed: editor.IStandaloneCodeEditor | undefined, doc: string | undefined): void {
  const isRepo = useStore((s) => s.git !== null)
  const showBlame = useStore((s) => s.settings?.['git.blame.inline'] ?? true)

  useEffect(() => {
    const model = ed?.getModel()
    if (!ed || !model || !doc || doc === SETTINGS_DOC || !isRepo) return
    const bars = ed.createDecorationsCollection()
    const note = ed.createDecorationsCollection()
    let stale = false
    let latest = 0
    let blamedFor = ''
    let blaming = false
    let base: string | null = null
    let blame: BlameLine[] = []
    let blamedText = ''
    let sinceSave: { version: number; hunks: Hunk[] | null } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const drawBars = () => {
      if (stale || model.isDisposed()) return
      if (base === null) return bars.clear()
      const changes = lineChanges(base, model.getValue(LF))
      if (!changes) return bars.clear()
      const { added, modified, deletedAfter } = changes
      const bar = (line: number, kind: string): editor.IModelDeltaDecoration => ({
        range: new monaco.Range(line, 1, line, 1),
        options: { linesDecorationsClassName: `change-bar ${kind}` }
      })
      bars.set([
        ...added.map((l) => bar(l, 'bar-added')),
        ...modified.map((l) => bar(l, 'bar-modified')),
        ...deletedAfter.map((l) => bar(Math.max(1, l), l === 0 ? 'bar-deleted-top' : 'bar-deleted'))
      ])
    }

    const drawNote = () => {
      const line = ed.getPosition()?.lineNumber
      if (stale || model.isDisposed() || !line || blame.length === 0) return note.clear()
      const version = model.getVersionId()
      if (sinceSave?.version !== version) {
        sinceSave = { version, hunks: hunksBetween(blamedText, model.getValue(LF), 50) }
      }
      const at = sinceSave.hunks ? savedLine(sinceSave.hunks, line) : undefined
      const text = blameText(at === undefined ? undefined : blame[at - 1], Date.now())
      if (!text) return note.clear()
      const end = model.getLineMaxColumn(line)
      note.set([
        {
          range: new monaco.Range(line, end, line, end),
          options: { after: { content: `    ${text}`, inlineClassName: 'blame-note' }, showIfCollapsed: true }
        }
      ])
    }

    const load = async () => {
      const id = ++latest
      const { git } = window.meicode
      const index = await git.show('INDEX', doc)
      if (stale || id !== latest) return
      const untracked = useStore.getState().git?.files.some((f) => f.path === doc && f.worktree === '?')
      base = index ?? (untracked ? '' : null)
      drawBars()
    }

    /** Slow on a long history, so only after a save, a reload or a commit, and never twice at once. */
    const loadBlame = async (): Promise<void> => {
      const wantedFor = `${useStore.getState().git?.head} ${savedVersion(doc)}`
      // Blame describes the file on disk, so it only lines up with a saved buffer.
      if (!showBlame || stale || blaming || wantedFor === blamedFor || isDirty(doc)) return
      blaming = true
      const text = model.getValue(LF)
      const lines = await window.meicode.git.blame(doc).catch(() => [])
      blaming = false
      if (stale) return
      blamedFor = wantedFor
      blame = lines
      blamedText = text
      sinceSave = undefined
      drawNote()
      return loadBlame()
    }
    // Git can fail for a moment during a checkout; the next refresh draws again.
    const reload = () => {
      load().catch(() => {})
      void loadBlame()
    }
    reload()

    // Subscribed rather than a dependency: a refresh must not clear what is drawn, or it flickers.
    const stopStore = useStore.subscribe((s, before) => s.gitVersion !== before.gitVersion && reload())
    const subscriptions = [
      model.onDidChangeContent(() => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          drawBars()
          drawNote()
        }, 300)
        note.clear()
      }),
      // While typing, the timer above draws it; comparing the whole file on every key would freeze.
      ed.onDidChangeCursorPosition(() => (sinceSave?.version === model.getVersionId() || !isDirty(doc)) && drawNote())
    ]
    return () => {
      stale = true
      clearTimeout(timer)
      stopStore()
      subscriptions.forEach((s) => s.dispose())
      bars.clear()
      note.clear()
    }
  }, [ed, doc, isRepo, showBlame])
}
