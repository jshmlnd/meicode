import { type MouseEvent, useEffect, useState } from 'react'
import { Markdown } from '@/components/markdown'
import { Scrollbar } from '@/components/scrollbar'
import { toast } from '../ui/toast'
import { open } from '../editor/actions'
import { getModel } from '../editor/models'
import { noteId } from '../editor/tabs'
import { errorText } from '../errors'
import { linkedPath } from './markdown'

async function openLinked(path: string): Promise<void> {
  // By the disk's own spelling, so one file never gets two documents.
  const files = await window.meicode.search.files()
  const found = files.find((f) => f.toLowerCase() === path.toLowerCase())
  if (found) open({ kind: 'file', path: found })
  else toast(`${path} was not found`)
}

export function MarkdownPreview({ doc }: { doc: string }) {
  const [text, setText] = useState('')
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
        const draw = () => !model.isDisposed() && setText(model.getValue())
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
    <Scrollbar variant="gooey" autoHide label="Preview" className="fill">
      <div className="markdown-preview" onClick={onClick}>
        <Markdown text={text} topLevel={1} />
      </div>
    </Scrollbar>
  )
}
