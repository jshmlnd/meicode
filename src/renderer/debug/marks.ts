import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect } from 'react'
import { monaco } from '../monaco/setup'
import { pick } from '../palette/Palette'
import { type Breakpoint, breakpointsFor, change, remove, toggle, useBreakpoints } from './breakpoints'
import { useDebug } from './state'

const NEVER_GROWS = 1 // monaco TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges

const FIELDS = [
  ['condition', 'Condition', 'Stop only when this is true'],
  ['hitCondition', 'Hit Count', 'Stop after this many times'],
  ['logMessage', 'Log Message', 'Print this instead of stopping; {name} is replaced']
] as const

/** What a breakpoint can be told, in the palette. */
export function editBreakpoint(path: string, line: number): void {
  const found = breakpointsFor(path).find((b) => b.line === line)
  if (!found) toggle(path, line)
  const b: Breakpoint = found ?? { path, line, enabled: true }
  const ask = (field: (typeof FIELDS)[number][0], title: string, hint: string) =>
    pick(hint, [], b[field] ?? '', (typed) => ({
      label: typed ? `Set ${title.toLowerCase()}: ${typed}` : `Remove the ${title.toLowerCase()}`,
      run: () => change(b, { [field]: typed || undefined, verified: undefined })
    }))
  pick(`Breakpoint on line ${line}`, [
    ...FIELDS.map(([field, title, hint]) => ({ label: `Edit ${title}…`, detail: b[field], run: () => ask(field, title, hint) })),
    { label: b.enabled ? 'Disable Breakpoint' : 'Enable Breakpoint', run: () => change(b, { enabled: !b.enabled, verified: undefined }) },
    { label: 'Remove Breakpoint', run: () => remove(b) }
  ])
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function mark(b: Breakpoint): editor.IModelDeltaDecoration {
  const kind = !b.enabled ? 'bp-disabled' : b.verified === false ? 'bp-unverified' : b.logMessage ? 'bp-log' : b.condition || b.hitCondition ? 'bp-condition' : 'bp'
  const about = [b.message, b.condition && `Condition: ${b.condition}`, b.hitCondition && `Hit count: ${b.hitCondition}`, b.logMessage && `Log: ${b.logMessage}`]
  return {
    range: new monaco.Range(b.line, 1, b.line, 1),
    options: {
      stickiness: NEVER_GROWS,
      glyphMarginClassName: `breakpoint ${kind}`,
      glyphMarginHoverMessage: about.filter(Boolean).map((value) => ({ value: `\`\`\`\n${value}\n\`\`\`` }))
    }
  }
}

/** Breakpoints in the margin, and the line that is about to run. */
export function useBreakpointMarks(ed: editor.IStandaloneCodeEditor | undefined, doc: string | undefined): void {
  const file = doc && !doc.startsWith(':') ? doc : undefined
  const list = useBreakpoints((s) => s.list)
  const at = useDebug((s) => (s.at && file && same(s.at.path, file) ? s.at.line : null))

  useEffect(() => {
    ed?.updateOptions({ glyphMargin: !!file })
  }, [ed, file])

  useEffect(() => {
    const model = ed?.getModel()
    if (!ed || !model || !file) return
    const mine = breakpointsFor(file).filter((b) => b.line <= model.getLineCount())
    const marks = ed.createDecorationsCollection(mine.map(mark))
    // Lines typed above move a breakpoint with its line.
    const typed = model.onDidChangeContent(() => {
      const lines = marks.getRanges().map((r) => r.startLineNumber)
      if (lines.every((line, i) => line === mine[i]!.line)) return
      const moved = new Map(mine.map((b, i) => [b, lines[i]!]))
      useBreakpoints.setState((s) => ({ list: s.list.map((b) => (moved.has(b) ? { ...b, line: moved.get(b)! } : b)) }))
    })
    const clicked = ed.onMouseDown((e) => {
      if (e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return
      const line = e.target.position!.lineNumber
      if (e.event.rightButton) editBreakpoint(file, line)
      else toggle(file, line)
    })
    return () => {
      typed.dispose()
      clicked.dispose()
      marks.clear()
    }
  }, [ed, file, list])

  useEffect(() => {
    if (!ed?.getModel() || at === null) return
    const marks = ed.createDecorationsCollection([
      { range: new monaco.Range(at, 1, at, 1), options: { isWholeLine: true, className: 'running-line', glyphMarginClassName: 'running-arrow' } }
    ])
    return () => marks.clear()
  }, [ed, file, at])
}
