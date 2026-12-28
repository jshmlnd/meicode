import { useState } from 'react'
import { ArrowRightLeft, Check, Trash2 } from 'lucide-react'
import { AnimatedCheckbox } from '@/components/animated-checkbox'
import { BulkActionBar } from '@/components/bulk-action-bar'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { KanbanBoard } from '@/components/kanban-board'
import { toast } from '../ui/toast'
import type { Item } from '../../shared/api'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { places, sections } from './notes'

const attempt = (what: string, done: Promise<unknown>) =>
  done.catch((e: unknown) => void toast(`Could not ${what}`, { description: errorText(e) }))

const column = (repoId: number | null) => String(repoId ?? 'general')

/** Every TODO, a column for each repository. Dragging moves one, a press picks it. */
export function Board() {
  const { notes: api } = window.meicode
  const list = useStore((s) => s.notes)
  const error = useStore((s) => s.notesError)
  const [picked, setPicked] = useState<number[]>([])
  const [deleting, setDeleting] = useState(false)
  if (error) return <p className="empty">{error}</p>
  if (!list) return null

  const all = places(list, 'todo')
  const todos = sections(list, 'todo').flatMap((s) => s.items).toSorted((a, b) => Number(a.done) - Number(b.done))
  const chosen = todos.filter((i) => picked.includes(i.id))
  const each = (what: string, run: (item: Item) => Promise<void>) =>
    attempt(what, Promise.all(chosen.map(run))).then(() => setPicked([]))
  const toggle = (id: number) => setPicked((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]))

  return (
    <div className="board">
      <KanbanBoard
        size="sm"
        label="TODO board"
        className="h-full items-stretch"
        columns={all.map(({ repoId, name }) => ({ id: column(repoId), title: name, color: repoId === list.current ? 'var(--accent)' : undefined }))}
        cards={todos.map((i) => ({ id: String(i.id), column: column(i.repoId), title: i.text }))}
        // Only the column is kept: TODOs have no order of their own.
        onChange={(_, { id, column: to }) => {
          const place = all.find(({ repoId }) => column(repoId) === to)
          if (place && todos.find((i) => String(i.id) === id)?.repoId !== place.repoId) void attempt('move it', api.move(Number(id), place.repoId))
        }}
        onSelect={({ id }) => toggle(Number(id))}
        renderCard={({ id }) => {
          const item = todos.find((i) => String(i.id) === id)
          return (
            item && (
              <div className="board-card" data-picked={picked.includes(item.id) || undefined}>
                <AnimatedCheckbox aria-label={`Done: ${item.text}`} checked={item.done} onCheckedChange={(on) => void attempt('tick it', api.setDone(item.id, on === true))} />
                <span className={item.done ? 'done' : undefined}>{item.text}</span>
              </div>
            )
          )
        }}
      />
      <BulkActionBar
        fixed={false}
        size="sm"
        color="var(--popover)"
        noun={['TODO', 'TODOs']}
        count={chosen.length}
        total={todos.length}
        onClear={() => setPicked([])}
        onSelectAll={() => setPicked(todos.map((i) => i.id))}
        actions={[
          { id: 'done', label: 'Done', icon: <Check />, onSelect: () => each('tick them', (i) => api.setDone(i.id, true)) },
          {
            id: 'move', label: 'Move…', icon: <ArrowRightLeft />,
            // Two repos can share a name, so the folder is part of the label.
            onSelect: () => pick(`Move ${chosen.length} to`, all.map(({ repoId, name, path }) => ({ label: path ? `${name} (${path})` : name, run: () => void each('move them', (i) => api.move(i.id, repoId)) })))
          },
          { id: 'delete', label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(true) }
        ]}
      />
      <ConfirmDialog
        open={deleting}
        title={chosen.length === 1 ? `Delete "${chosen[0]!.text}"?` : `Delete ${chosen.length} TODOs?`}
        description="They cannot be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void each('delete them', (i) => api.remove(i.id)).then(() => setDeleting(false))}
        onOpenChange={() => setDeleting(false)}
      />
    </div>
  )
}
