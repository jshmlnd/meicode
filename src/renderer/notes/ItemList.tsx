import { type FormEvent, useState } from 'react'
import { Columns3 } from 'lucide-react'
import { AnimatedCheckbox } from '@/components/animated-checkbox'
import { Button } from '@/components/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ContextMenu, type ContextMenuItem } from '@/components/context-menu'
import { EmptyState } from '@/components/empty-state'
import { List } from '@/components/list'
import { Scrollbar } from '@/components/scrollbar'
import { TextInput } from '@/components/text-input'
import { Tooltip } from '@/components/tooltip'
import { toast } from '../ui/toast'
import type { Item } from '../../shared/api'
import { closeTabs, open, openText } from '../editor/actions'
import { isDirty } from '../editor/models'
import { noteDoc } from '../editor/tabs'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { NameInput } from '../ui/NameInput'
import { sections } from './notes'

const attempt = (what: string, done: Promise<unknown>) =>
  done.catch((e: unknown) => void toast(`Could not ${what}`, { description: errorText(e) }))

export function ItemList({ kind }: { kind: Item['kind'] }) {
  const { notes: api } = window.meicode
  const list = useStore((s) => s.notes)
  const error = useStore((s) => s.notesError)
  const [typed, setTyped] = useState('')
  const [closed, setClosed] = useState<string[]>([])
  const [editing, setEditing] = useState<number>()
  const [deleting, setDeleting] = useState<Item>()
  const label = kind === 'todo' ? 'TODO' : 'note'
  const target = list?.repos.find((r) => r.id === list.current)?.name ?? 'General'
  const shown = list ? sections(list, kind) : []

  const add = async (e: FormEvent) => {
    e.preventDefault()
    const text = typed.trim()
    if (!text) return
    setTyped('')
    try {
      const id = await api.add(kind, text)
      if (kind === 'note') openText({ kind, id })
    } catch (err) {
      setTyped((now) => now || text)
      toast(`Could not add the ${label}`, { description: errorText(err) })
    }
  }

  const rename = (item: Item, text: string) => {
    setEditing(undefined)
    if (text && text !== item.text) void attempt('rename it', api.setText(item.id, text))
  }

  const remove = async ({ id }: Item) => {
    setDeleting(undefined)
    await attempt(
      'delete it',
      api.remove(id).then(() => closeTabs((t) => t.kind === 'note' && t.id === id))
    )
  }

  const move = (item: Item) => {
    const to = (name: string, repoId: number | null) => ({
      label: name,
      run: () => void attempt('move it', api.move(item.id, repoId))
    })
    const repos = list!.repos.toSorted((a, b) => a.name.localeCompare(b.name))
    // Two repos can share a name, so the folder is part of the label.
    pick(`Move "${item.text}" to`, [to('General', null), ...repos.map((r) => to(`${r.name} (${r.path})`, r.id))])
  }

  const menuItems = (item: Item): ContextMenuItem[] => {
    const { repoId } = item
    return [
      { label: 'Rename', onSelect: () => setEditing(item.id) },
      { label: 'Move to repository…', onSelect: () => move(item) },
      ...(repoId === null
        ? []
        : [{ label: 'Open repository', onSelect: () => void attempt('open the repository', api.openRepo(repoId)) }]),
      { label: 'Delete', danger: true, onSelect: () => (kind === 'note' ? setDeleting(item) : void remove(item)) }
    ]
  }

  const ids = shown.map((s) => String(s.repoId))
  return (
    <>
      <form className="flex items-center gap-1 px-3 pt-1 pb-3" onSubmit={(e) => void add(e)}>
        <TextInput className="min-w-0 flex-1" label={`New ${label}`} hideLabel placeholder={`Add to ${target}`} value={typed} onValueChange={setTyped} />
        {kind === 'todo' && (
          <Tooltip label="Open the board">
            <Button variant="ghost" size="sm" className="w-9 px-0" aria-label="Open the board" onClick={() => open({ kind: 'board' })}>
              <Columns3 />
            </Button>
          </Tooltip>
        )}
      </form>
      <Scrollbar autoHide label={kind === 'todo' ? 'TODO' : 'Notes'} className="fill">
        {error && <p className="empty">{error}</p>}
        {list && !error && shown.length === 0 && (
          <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="todo" />} title={`No ${label}s yet.`} description="Type one above and press Enter." />
        )}
        {shown.length > 0 && (
          <List
            className="px-3 pb-3"
            value={ids.filter((id) => !closed.includes(id))}
            onValueChange={(open) => setClosed(ids.filter((id) => !open.includes(id)))}
            sections={shown.map((s) => ({
              id: String(s.repoId),
              title: s.name,
              count: s.items.length,
              content: (
                <div title={s.path ?? undefined}>
                  {s.items.map((item) => (
                    <ContextMenu key={item.id} items={menuItems(item)} className="flex py-1">
                      {editing === item.id ? (
                        <NameInput initial={item.text} wholeName onDone={(text) => rename(item, text)} />
                      ) : kind === 'note' ? (
                        <button className="note-link" onClick={() => open({ kind, id: item.id })}>
                          {item.text}
                        </button>
                      ) : (
                        <AnimatedCheckbox
                          className="text-sm wrap-anywhere"
                          checked={item.done}
                          onCheckedChange={(on) => void attempt('tick it', api.setDone(item.id, on === true))}
                          label={<span className={item.done ? 'done' : undefined}>{item.text}</span>}
                        />
                      )}
                    </ContextMenu>
                  ))}
                  {kind === 'todo' && s.items.some((i) => i.done) && (
                    <Button variant="outline" size="sm" className="mt-2" onClick={() => void attempt('clear them', api.clearDone(s.repoId))}>
                      Clear done
                    </Button>
                  )}
                </div>
              )
            }))}
          />
        )}
      </Scrollbar>
      <ConfirmDialog
        open={deleting !== undefined}
        title={`Delete "${deleting?.text ?? ''}"?`}
        description={`It cannot be restored.${deleting && isDirty(noteDoc(deleting.id)) ? ' It has unsaved changes, which will be lost.' : ''}`}
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove(deleting!)}
        onOpenChange={() => setDeleting(undefined)}
      />
    </>
  )
}
