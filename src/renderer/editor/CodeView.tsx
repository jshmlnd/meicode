import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect, useRef, useState } from 'react'
import { useDebugDecorations } from '../debug/useDebugDecorations'
import { monaco, setupMonaco } from '../monaco/setup'
import { errorText } from '../errors'
import { useStore } from '../store'
import { isHere } from '../review/open'
import { useFindings } from '../review/useFindings'
import { useReview } from '../review/state'
import { useShareCursors } from '../liveshare/share'
import { useScmDecorations } from '../scm/useScmDecorations'
import { watchFocus } from './focus'
import { getModel } from './models'

export function editorOptions(): editor.IEditorOptions & editor.IGlobalEditorOptions {
  const s = useStore.getState().settings
  return {
    automaticLayout: true,
    fixedOverflowWidgets: true,
    tabCompletion: 'onlySnippets',
    // Its list of places can show only files that are open.
    gotoLocation: { multipleDefinitions: 'goto' },
    ...(s && { fontSize: s['editor.fontSize'], tabSize: s['editor.tabSize'], wordWrap: s['editor.wordWrap'] })
  }
}

const editors = new Map<string, editor.IStandaloneCodeEditor>()
/** The editor of the active group, if it shows text. */
export function activeEditor(): editor.IStandaloneCodeEditor | undefined {
  const ed = editors.get(useStore.getState().editor.activeGroup)
  return ed?.getModel() ? ed : undefined
}

const MESSAGES = {
  binary: 'This file is not shown because it is binary or not UTF-8 text.',
  tooLarge: 'This file is not shown because it is larger than 50 MB.'
}

/** One Monaco editor per group; tabs swap its model. Without a `doc` it waits, and keeps where each text was. */
export function CodeView({ groupId, doc, hidden }: { groupId: string; doc: string | null; hidden: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [ed, setEd] = useState<editor.IStandaloneCodeEditor>()
  const [message, setMessage] = useState<string>()
  const viewStates = useRef(new Map<string, editor.ICodeEditorViewState | null>())
  const settings = useStore((s) => s.settings)
  const reveal = useStore((s) => s.reveal)
  const focused = useStore((s) => s.editor.activeGroup === groupId)
  const [shown, setShown] = useState<string>()
  const watch = useRef<ReturnType<typeof watchFocus>>(null)
  // The last place to go to; going there clears it, which is no new request.
  const asked = useRef(reveal)
  if (reveal) asked.current = reveal

  useEffect(() => {
    let created: editor.IStandaloneCodeEditor | undefined
    let gone = false
    void setupMonaco().then(() => {
      if (gone) return
      created = monaco.editor.create(host.current!, { ...editorOptions(), glyphMargin: true, model: null })
      created.onDidChangeCursorPosition(({ position }) =>
        useStore.setState({ cursor: { line: position.lineNumber, column: position.column } })
      )
      editors.set(groupId, created)
      setEd(created)
    })
    return () => {
      gone = true
      if (created && editors.get(groupId) === created) editors.delete(groupId)
      created?.dispose()
    }
  }, [])

  useEffect(() => ed?.updateOptions(editorOptions()), [ed, settings])

  useEffect(() => {
    if (!ed) return
    if (doc === null) {
      ed.setModel(null)
      setShown(undefined)
      return
    }
    let stale = false
    getModel(doc).then(
      (model) => {
        if (stale) return
        setMessage(typeof model === 'string' ? MESSAGES[model] : undefined)
        ed.setModel(typeof model === 'string' ? null : model)
        ed.restoreViewState(viewStates.current.get(doc) ?? null)
        setShown(doc)
      },
      (e: unknown) => {
        if (stale) return
        ed.setModel(null)
        setMessage(`Could not open this file. ${errorText(e)}`)
      }
    )
    const states = viewStates.current
    return () => {
      stale = true
      if (ed.getModel()) states.set(doc, ed.saveViewState())
    }
  }, [ed, doc])

  useScmDecorations(ed, shown === doc ? shown : undefined)
  useDebugDecorations(ed, shown === doc ? shown : undefined)
  useShareCursors(ed, shown === doc && !hidden ? shown : undefined)
  const branch = useStore((s) => s.git?.branch)
  const reviewed = useReview((s) => isHere(s, branch))
  useFindings(ed, shown === doc && reviewed ? shown : undefined)

  useEffect(() => {
    watch.current = watchFocus()
    return watch.current.stop
  }, [doc, focused, hidden, asked.current])

  useEffect(() => {
    if (!ed || shown !== doc || !focused || hidden) return
    if (reveal?.doc === doc) {
      const position = { lineNumber: reveal.line, column: reveal.column }
      ed.setPosition(position)
      ed.revealPositionInCenter(position)
      useStore.setState({ reveal: null })
    }
    if (watch.current?.movedOn()) return
    // Browsing the tree keeps focus there, so F2 and Delete still mean the file.
    // So do the arrow keys that walk along the tabs.
    if (!document.activeElement?.matches('[role=tree] *, [aria-label="Open files"] :focus-visible')) ed.focus()
  }, [ed, shown, doc, focused, hidden, reveal])

  return (
    <div className="code-view" hidden={hidden}>
      <div ref={host} className="code-host" hidden={!!message} />
      {message && <p className="empty centered">{message}</p>}
    </div>
  )
}
