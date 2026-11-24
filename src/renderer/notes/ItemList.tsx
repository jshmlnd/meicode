import { type FormEvent, useState } from 'react'
import { AnimatedCheckbox } from 'zjkm-ui/animated-checkbox'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import type { Item } from '../../shared/api'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { ContextMenu } from '../ui/ContextMenu'
import { NameInput } from '../ui/NameInput'
import { sections } from './notes'

const attempt = (what: string, done: Promise<unknown>) =>
  done.catch((e: unknown) => void toast(`Could not ${what}`, { description: errorText(e) }))

export function ItemList({ kind }: { kind: Item['kind'] }) {
  const { notes: api } = window.meicode
  const list = useStore((s) => s.notes)
  const error = useStore((s) => s.notesError)
  const [typed, setTyped] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; item: Item }>()
  const [editing, setEditing] = useState<number>()
  const label = kind === 'todo' ? 'TODO' : 'note'
  const target = list?.repos.find((r) => r.id === list.current)?.name ?? 'General'
  const shown = list ? sections(list, kind) : []

  const add = async (e: FormEvent) => {
    e.preventDefault()
    const text = typed.trim()
    if (!text) return
    setTyped('')
    try {
      await api.add(kind, text)
    } catch (err) {
      setTyped((now) => now || text)
      toast(`Could not add the ${label}`, { description: errorText(err) })
    }
  }

  const rename = (item: Item, text: string) => {
    setEditing(undefined)
    if (text && text !== item.text) void attempt('rename it', api.setText(item.id, text))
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

  const menuItems = ({ item }: { item: Item }) => {
    const { repoId } = item
    return [
      { label: 'Rename', run: () => setEditing(item.id) },
      { label: 'Move to repository…', run: () => move(item) },
      ...(repoId === null
        ? []
        : [{ label: 'Open repository', run: () => void attempt('open the repository', api.openRepo(repoId)) }]),
      { label: 'Delete', run: () => void attempt('delete it', api.remove(item.id)) }
    ]
  }

  return (
    <>
      <form className="search-form" onSubmit={(e) => void add(e)}>
        <input
          aria-label={`New ${label}`}
          placeholder={`Add to ${target}`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </form>
      <ThinScrollbar label={kind === 'todo' ? 'TODO' : 'Notes'} className="fill">
        {error && <p className="empty">{error}</p>}
        {list && !error && shown.length === 0 && <p className="empty">No {label}s yet.</p>}
        {shown.map((s) => (
          <details key={s.repoId} className="item-section" open>
            <summary title={s.path ?? undefined}>
              {s.name} <kbd>{s.items.length}</kbd>
            </summary>
            {s.items.map((item) => (
              <div
                key={item.id}
                className="item-row"
                onContextMenu={(e) => setMenu({ x: e.clientX, y: e.clientY, item })}
              >
                {editing === item.id ? (
                  <NameInput initial={item.text} wholeName onDone={(text) => rename(item, text)} />
                ) : (
                  <AnimatedCheckbox
                    color="var(--accent)"
                    checked={item.done}
                    onChange={(e) => void attempt('tick it', api.setDone(item.id, e.target.checked))}
                  >
                    <span className={item.done ? 'done' : undefined}>{item.text}</span>
                  </AnimatedCheckbox>
                )}
              </div>
            ))}
            {s.items.some((i) => i.done && kind === 'todo') && (
              <button className="link" onClick={() => void attempt('clear them', api.clearDone(s.repoId))}>
                Clear done
              </button>
            )}
          </details>
        ))}
      </ThinScrollbar>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(undefined)} />}
    </>
  )
}
