import { type MouseEvent, useEffect, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import { open } from '../editor/actions'
import { getModel } from '../editor/models'
import { noteId } from '../editor/tabs'
import { errorText } from '../errors'
import { linkedPath, renderMarkdown } from './markdown'

async function openLinked(path: string): Promise<void> {
  // By the disk's own spelling, so one file never gets two documents.
  const files = await window.meicode.search.files()
  const found = files.find((f) => f.toLowerCase() === path.toLowerCase())
  if (found) open({ kind: 'file', path: found })
  else toast(`${path} was not found`)
}

export function MarkdownPreview({ doc }: { doc: string }) {
  const [html, setHtml] = useState('')
  const [error, setError] = useState<string>()

  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop = () => {}
    getModel(doc).then(
      (model) => {
        if (stale) return
        if (typeof model === 'string') return setError('It is not text, or it is too large.')
        // shortcut: the whole text is drawn again after each pause, move it to a worker if a huge file stutters
        const draw = () => !model.isDisposed() && setHtml(renderMarkdown(model.getValue()))
        draw()
        const typing = model.onDidChangeContent(() => {
          clearTimeout(timer)
          timer = setTimeout(draw, 150)
        })
        stop = () => typing.dispose()
      },
      (e: unknown) => !stale && setError(errorText(e))
    )
    return () => {
      stale = true
      clearTimeout(timer)
      stop()
    }
  }, [doc])

  const onClick = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a')
    if (!link) return
    e.preventDefault()
    const path = noteId(doc) === null ? linkedPath(doc, link.getAttribute('href') ?? '') : null
    if (path) void openLinked(path)
    else window.open(link.href) // the main process decides what may open
  }

  if (error) return <p className="empty">Could not preview this. {error}</p>
  return (
    <ThinScrollbar label="Preview" className="fill">
      {/* Sanitized by renderMarkdown. */}
      <div className="markdown-preview" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    </ThinScrollbar>
  )
}
