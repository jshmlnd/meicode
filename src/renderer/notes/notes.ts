import type { Item, NotesList } from '../../shared/api'
import { errorText } from '../errors'
import { useStore } from '../store'

export interface Section {
  repoId: number | null
  name: string
  path: string | null
  items: Item[]
}

/** The open repo first, then by name, General last. Empty ones are left out. */
export function sections(list: NotesList, kind: Item['kind']): Section[] {
  const first = (id: number) => (id === list.current ? 0 : 1)
  const repos = list.repos.toSorted((a, b) => first(a.id) - first(b.id) || a.name.localeCompare(b.name))
  return [
    ...repos.map(({ id, name, path }) => ({ repoId: id, name, path })),
    { repoId: null, name: 'General', path: null }
  ]
    .map((s) => ({ ...s, items: list.items.filter((i) => i.kind === kind && i.repoId === s.repoId) }))
    .filter((s) => s.items.length > 0)
}

export async function refreshNotes(): Promise<void> {
  try {
    useStore.setState({ notes: await window.meicode.notes.list(), notesError: null })
  } catch (e) {
    useStore.setState({ notesError: errorText(e) })
  }
}
