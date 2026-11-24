import { type MouseEvent, useEffect, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { getModel } from '../editor/models'
import { errorText } from '../errors'
import { renderMarkdown } from './markdown'

export function NotePreview({ doc }: { doc: string }) {
  const [html, setHtml] = useState('')
  const [error, setError] = useState<string>()

  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop = () => {}
    getModel(doc).then(
      (model) => {
        if (stale || typeof model === 'string') return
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
    window.open(link.href) // the main process decides what may open
  }

  if (error) return <p className="empty">Could not open this note. {error}</p>
  return (
    <ThinScrollbar label="Preview" className="fill">
      {/* Sanitized by renderMarkdown. */}
      <div className="note-preview" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    </ThinScrollbar>
  )
}
