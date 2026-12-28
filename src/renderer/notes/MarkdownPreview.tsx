import type { MouseEvent } from 'react'
import { Markdown } from '@/components/markdown'
import { Scrollbar } from '@/components/scrollbar'
import { toast } from '../ui/toast'
import { open } from '../editor/actions'
import { noteId } from '../editor/tabs'
import { useDocText } from '../editor/useDocText'
import { linkedPath } from './markdown'

async function openLinked(path: string): Promise<void> {
  // By the disk's own spelling, so one file never gets two documents.
  const files = await window.meicode.search.files()
  const found = files.find((f) => f.toLowerCase() === path.toLowerCase())
  if (found) open({ kind: 'file', path: found })
  else toast(`${path} was not found`)
}

export function MarkdownPreview({ doc }: { doc: string }) {
  const { text = '', error } = useDocText(doc)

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
    <Scrollbar autoHide label="Preview" className="fill">
      <div className="markdown-preview" onClick={onClick}>
        <Markdown text={text} topLevel={1} />
      </div>
    </Scrollbar>
  )
}
