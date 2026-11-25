import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { monaco } from '../monaco/setup'
import { Comment } from './Comment'
import { type Finding, placeOf } from './findings'
import { useReview } from './state'

/** Where each finding is in a document, by its decoration: that one follows edits, and outlives the editors. */
const tracked = new WeakMap<editor.ITextModel, Map<string, string>>()
const NEVER_GROWS = 1 // monaco TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges

export function placeIn(model: editor.ITextModel, f: Finding): number | null {
  const ids = tracked.get(model) ?? new Map<string, string>()
  tracked.set(model, ids)
  const id = ids.get(f.id)
  if (id !== undefined) {
    const range = model.getDecorationRange(id)
    if (range && (!range.isEmpty() || !f.text.trim())) return range.startLineNumber
    // All of the line was deleted. It may be back.
    const at = range?.startLineNumber ?? 0
    const back = [at, at - 1, at + 1].find((n) => n >= 1 && n <= model.getLineCount() && model.getLineContent(n) === f.text)
    if (back === undefined) return null
    return track(model, ids, f, back)
  }
  const line = placeOf(f, model.getLinesContent())
  if (line === null) return null
  return track(model, ids, f, line)
}

/** Whether the line it is about is another one now, or none. */
export function isChanged(model: editor.ITextModel, f: Finding): boolean {
  const line = placeIn(model, f)
  return line === null || model.getLineContent(line) !== f.text
}

function track(model: editor.ITextModel, ids: Map<string, string>, f: Finding, line: number): number {
  const old = ids.get(f.id)
  const range = new monaco.Range(line, 1, line, model.getLineMaxColumn(line))
  ids.set(f.id, model.deltaDecorations(old === undefined ? [] : [old], [{ range, options: { stickiness: NEVER_GROWS } }])[0]!)
  return line
}

/** Comments below the lines they are about. A zone holds the space, and a widget on top of it takes the clicks. */
export function useFindings(ed: editor.ICodeEditor | undefined, path: string | undefined): void {
  // Only which ones: a comment shows what changes about its finding itself.
  const ids = useReview((s) => s.findings.filter((f) => f.path === path).map((f) => f.id).join())
  useEffect(() => {
    const model = ed?.getModel()
    const own = useReview.getState().findings.filter((f) => f.path === path)
    if (!ed || !model || own.length === 0) return
    const shown = new Map<string, () => void>()

    const add = (f: Finding, line: number) => {
      const box = document.createElement('div')
      box.className = 'finding-box'
      const root = createRoot(box)
      root.render(<Comment finding={f} />)
      const fit = () => {
        const { contentLeft, contentWidth, verticalScrollbarWidth } = ed.getLayoutInfo()
        Object.assign(box.style, { left: `${contentLeft}px`, width: `${contentWidth - verticalScrollbarWidth}px` })
      }
      fit()
      const widget: editor.IOverlayWidget = { getId: () => `finding-${f.id}`, getDomNode: () => box, getPosition: () => null }
      const zone: editor.IViewZone = {
        afterLineNumber: line,
        heightInPx: 60,
        domNode: document.createElement('div'),
        onDomNodeTop: (top) => (box.style.top = `${top}px`)
      }
      let id = ''
      ed.addOverlayWidget(widget)
      ed.changeViewZones((zones) => (id = zones.addZone(zone)))
      const size = new ResizeObserver(() => {
        if (box.offsetHeight === 0 || box.offsetHeight === zone.heightInPx) return
        zone.heightInPx = box.offsetHeight
        ed.changeViewZones((zones) => zones.layoutZone(id))
      })
      size.observe(box)
      const layout = ed.onDidLayoutChange(fit)
      shown.set(f.id, () => {
        size.disconnect()
        layout.dispose()
        ed.changeViewZones((zones) => zones.removeZone(id))
        ed.removeOverlayWidget(widget)
        // Not while React renders.
        setTimeout(() => root.unmount())
      })
    }
    const draw = () => {
      if (model.isDisposed() || ed.getModel() !== model) return
      for (const f of own) {
        const line = placeIn(model, f)
        const remove = shown.get(f.id)
        if (line !== null && !remove) add(f, line)
        if (line === null && remove) {
          remove()
          shown.delete(f.id)
        }
      }
      const gone = own.filter((f) => isChanged(model, f)).map((f) => f.id)
      const { gone: before } = useReview.getState()
      const next = [...before.filter((id) => !own.some((f) => f.id === id)), ...gone]
      if (next.join() !== before.join()) useReview.setState({ gone: next })
    }
    draw()
    let timer: ReturnType<typeof setTimeout> | undefined
    const typed = model.onDidChangeContent(() => {
      clearTimeout(timer)
      timer = setTimeout(draw, 300)
    })
    return () => {
      clearTimeout(timer)
      typed.dispose()
      shown.forEach((remove) => remove())
      if (model.isDisposed()) return
      // Dismissed ones, and those of an older review.
      const ids = tracked.get(model)
      const left = new Set(useReview.getState().findings.map((f) => f.id))
      for (const [id, decoration] of ids ?? []) {
        if (left.has(id)) continue
        model.deltaDecorations([decoration], [])
        ids!.delete(id)
      }
    }
  }, [ed, path, ids])
}
