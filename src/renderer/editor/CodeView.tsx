import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect, useRef, useState } from 'react'
import { monaco, setupMonaco } from '../monaco/setup'
import { errorText } from '../errors'
import { useStore } from '../store'
import { isHere } from '../review/open'
import { useFindings } from '../review/useFindings'
import { useReview } from '../review/state'
import { useBreakpointMarks } from '../debug/marks'
import { useShareCursors } from '../liveshare/share'
import { useScmDecorations } from '../scm/useScmDecorations'
import { getModel } from './models'

export function editorOptions(): editor.IEditorOptions & editor.IGlobalEditorOptions {
  const s = useStore.getState().settings
  return {
    automaticLayout: true,
    fixedOverflowWidgets: true,
    // Its list of places can show only files that are open.
    gotoLocation: { multipleDefinitions: 'goto' },
    ...(s && { fontSize: s['editor.fontSize'], tabSize: s['editor.tabSize'], wordWrap: s['editor.wordWrap'] })
  }
}

const MESSAGES = {
  binary: 'This file is not shown because it is binary or not UTF-8 text.',
  tooLarge: 'This file is not shown because it is larger than 50 MB.'
}

/** One Monaco editor per group; tabs swap its model. */
export function CodeView({ groupId, doc, hidden }: { groupId: string; doc: string; hidden: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [ed, setEd] = useState<editor.IStandaloneCodeEditor>()
  const [message, setMessage] = useState<string>()
  const viewStates = useRef(new Map<string, editor.ICodeEditorViewState | null>())
  const settings = useStore((s) => s.settings)
  const reveal = useStore((s) => s.reveal)
  const focused = useStore((s) => s.editor.activeGroup === groupId)
  const [shown, setShown] = useState<string>()

  useEffect(() => {
    let created: editor.IStandaloneCodeEditor | undefined
    let gone = false
    void setupMonaco().then(() => {
      if (gone) return
      created = monaco.editor.create(host.current!, { ...editorOptions(), model: null })
      created.onDidChangeCursorPosition(({ position }) =>
        useStore.setState({ cursor: { line: position.lineNumber, column: position.column } })
      )
      setEd(created)
    })
    return () => {
      gone = true
      created?.dispose()
    }
  }, [])

  useEffect(() => ed?.updateOptions(editorOptions()), [ed, settings])

  useEffect(() => {
    if (!ed) return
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

  useScmDecorations(ed, shown === doc ? doc : undefined)
  useBreakpointMarks(ed, shown === doc ? doc : undefined)
  useShareCursors(ed, shown === doc && !hidden ? doc : undefined)
  const branch = useStore((s) => s.git?.branch)
  const reviewed = useReview((s) => isHere(s, branch))
  useFindings(ed, shown === doc && reviewed ? doc : undefined)

  useEffect(() => {
    if (!ed || shown !== doc || !focused || hidden) return
    if (reveal?.doc === doc) {
      const position = { lineNumber: reveal.line, column: reveal.column }
      ed.setPosition(position)
      ed.revealPositionInCenter(position)
      useStore.setState({ reveal: null })
    }
    // Browsing the tree keeps focus there, so F2 and Delete still mean the file.
    if (!document.activeElement?.closest('[role=tree]')) ed.focus()
  }, [ed, shown, doc, focused, hidden, reveal])

  return (
    <div className="code-view" hidden={hidden}>
      <div ref={host} className="code-host" hidden={!!message} />
      {message && <p className="empty centered">{message}</p>}
    </div>
  )
}
