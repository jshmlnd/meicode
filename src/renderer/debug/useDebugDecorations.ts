import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect } from 'react'
import { monaco } from '../monaco/setup'
import { moveLines } from './config'
import { setBreakpoints, toggleBreakpoint, useDebug } from './state'

/** The edit whose lines were moved last; two editors may show one document. */
const moved = new WeakMap<editor.ITextModel, number>()

/** Breakpoints beside the lines, and the line the program is at. */
export function useDebugDecorations(ed: editor.IStandaloneCodeEditor | undefined, doc: string | undefined): void {
  useEffect(() => {
    const model = ed?.getModel()
    if (!ed || !model || !doc || doc.startsWith(':')) return
    const marks = ed.createDecorationsCollection()
    const draw = () => {
      if (model.isDisposed()) return
      const { breakpoints, status, frame, frames } = useDebug.getState()
      const at = (line: number, options: editor.IModelDecorationOptions) => ({ range: new monaco.Range(line, 1, line, 1), options })
      const top = frames.find((f) => !f.label)
      marks.set([
        ...(breakpoints[doc] ?? []).map((line) => at(line, { glyphMarginClassName: 'debug-breakpoint', glyphMarginHoverMessage: { value: 'Breakpoint' } })),
        ...(status !== 'idle' && frame?.path === doc
          ? [at(frame.line, { isWholeLine: true, className: 'debug-line', glyphMarginClassName: frame.id === top?.id ? 'debug-here' : 'debug-here debug-caller' })]
          : [])
      ])
    }
    draw()
    const stop = useDebug.subscribe((s, was) => (s.breakpoints !== was.breakpoints || s.frame !== was.frame || s.status !== was.status) && draw())
    const subscriptions = [
      ed.onMouseDown((e) => {
        if (e.event.leftButton && e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) toggleBreakpoint(doc, e.target.position.lineNumber)
      }),
      model.onDidChangeContent((e) => {
        const lines = useDebug.getState().breakpoints[doc]
        if (!lines || moved.get(model) === e.versionId) return
        moved.set(model, e.versionId)
        const next = moveLines(lines, e.changes, model.getLineCount())
        if (next.join() !== lines.join()) setBreakpoints(doc, next, false)
      })
    ]
    return () => {
      stop()
      subscriptions.forEach((s) => s.dispose())
      marks.clear()
    }
  }, [ed, doc])
}
