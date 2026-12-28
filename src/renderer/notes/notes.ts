import type { Item, NotesList } from '../../shared/api'
import { closeTabs, reconcile } from '../editor/actions'
import { isDirty } from '../editor/models'
import { noteDoc } from '../editor/tabs'
import { errorText } from '../errors'
import { useStore } from '../store'

export interface Section {
  repoId: number | null
  name: string
  path: string | null
  items: Item[]
}

/** Where an item can be: the open repo first, then by name, General last. */
export function places(list: NotesList, kind: Item['kind']): Omit<Section, 'items'>[] {
  const first = (id: number) => (id === list.current ? 0 : 1)
  const repos = list.repos.filter((r) => kind === 'note' || !r.hidden).toSorted((a, b) => first(a.id) - first(b.id) || a.name.localeCompare(b.name))
  return [
    ...repos.map(({ id, name, path }) => ({ repoId: id, name, path })),
    { repoId: null, name: 'General', path: null }
  ]
}

/** The places that have such items. */
export const sections = (list: NotesList, kind: Item['kind']): Section[] =>
  places(list, kind)
    .map((s) => ({ ...s, items: list.items.filter((i) => i.kind === kind && i.repoId === s.repoId) }))
    .filter((s) => s.items.length > 0)

export async function refreshNotes(): Promise<void> {
  let notes: NotesList
  try {
    notes = await window.meicode.notes.list()
  } catch (e) {
    return useStore.setState({ notesError: errorText(e) })
  }
  useStore.setState({ notes, notesError: null })
  const ids = new Set(notes.items.filter((i) => i.kind === 'note').map((i) => i.id))
  // A deleted note with unsaved edits stays open, so its text can be copied out.
  closeTabs((t) => t.kind === 'note' && !ids.has(t.id) && !isDirty(noteDoc(t.id)))
  reconcile([...ids].map((id) => ({ type: 'change', path: noteDoc(id) })))
}
