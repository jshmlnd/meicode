import { CaseSensitive, Regex, Replace } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/button'
import { List } from '@/components/list'
import { Scrollbar } from '@/components/scrollbar'
import { Search } from '@/components/search'
import { TextInput } from '@/components/text-input'
import { ToggleGroup } from '@/components/toggle-group'
import type { SearchMatch } from '../../shared/api'
import { openText } from '../editor/actions'
import { dirtyKeys } from '../editor/models'
import { errorText } from '../errors'
import { useStore } from '../store'
import { toast } from '../ui/toast'

const INPUT_ID = 'search-input'
const MAX = 2000
const OPTIONS = [
  { value: 'case', label: 'Match case', icon: <CaseSensitive /> },
  { value: 'regex', label: 'Regex', icon: <Regex /> },
  { value: 'replace', label: 'Replace', icon: <Replace /> }
]

export function showSearch(): void {
  useStore.getState().showSideView('search')
  // The view is still hidden until React renders the change.
  requestAnimationFrame(() => (document.getElementById(INPUT_ID) as HTMLInputElement | null)?.select())
}

const REPLACE = 'meicode:replace-in-files'
export function showReplace(): void {
  window.dispatchEvent(new Event(REPLACE))
  showSearch()
}

/** Lists places like the results of a search. */
export function showMatches(title: string, matches: SearchMatch[]): void {
  useStore.setState({ found: { title, matches } })
  useStore.getState().showSideView('search')
}

export function SearchView() {
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [options, setOptions] = useState<string[]>([])
  const [closed, setClosed] = useState<string[]>([])
  const [matches, setMatches] = useState<SearchMatch[]>()
  const [message, setMessage] = useState<string>()
  const latest = useRef(0)
  const byFile = useMemo(() => Object.entries(Object.groupBy(matches ?? [], (m) => m.path)), [matches])

  useEffect(() => {
    const show = () => setOptions((on) => [...new Set([...on, 'replace'])])
    window.addEventListener(REPLACE, show)
    return () => window.removeEventListener(REPLACE, show)
  }, [])

  const found = useStore((s) => s.found)
  useEffect(() => {
    if (!found) return
    latest.current++
    setMatches(found.matches)
    setClosed([])
    setMessage(found.title)
  }, [found])

  const flags = () => ({ regex: options.includes('regex'), caseSensitive: options.includes('case') })
  const run = async () => {
    if (!query) return
    const id = ++latest.current
    setMessage('Searching…')
    try {
      const found = await window.meicode.search.text(query, flags())
      // A slower, older search must not replace a newer one.
      if (id !== latest.current) return
      setMatches(found)
      setClosed([])
      setMessage(
        found.length === 0 ? 'No results' : found.length >= MAX ? `Showing first ${MAX} results` : `${found.length} result${found.length === 1 ? '' : 's'}`
      )
    } catch (err) {
      if (id !== latest.current) return
      setMatches(undefined)
      setMessage(errorText(err))
    }
  }

  const replaceAll = async () => {
    if (!query) return
    try {
      const found = await window.meicode.search.text(query, flags())
      if (found.length === 0) return setMessage('No results')
      const files = new Set(found.map((m) => m.path))
      const unsaved = dirtyKeys().filter((doc) => files.has(doc))
      if (unsaved.length > 0) return void toast('Save your edits first', { description: unsaved.join(', ') })
      const answer = await window.meicode.workspace.ask(
        `Replace ${found.length} match${found.length === 1 ? '' : 'es'} in ${files.size} file${files.size === 1 ? '' : 's'}? In files that are not open, this cannot be undone here.`,
        ['Replace', 'Cancel']
      )
      if (answer !== 0) return
      const { changed, skipped } = await window.meicode.search.replace(query, replacement, flags())
      toast(`Changed ${changed.length} file${changed.length === 1 ? '' : 's'}`, {
        description: skipped.length > 0 ? `Left alone, because they changed meanwhile: ${skipped.join(', ')}` : undefined
      })
      await run()
    } catch (e) {
      toast('Could not replace', { description: errorText(e) })
    }
  }

  const paths = byFile.map(([path]) => path)
  return (
    <div className="column">
      <div className="search-form">
        <Search
          id={INPUT_ID}
          placeholder="Search (Enter)"
          value={query}
          onValueChange={setQuery}
          onSearch={() => void run()}
          className="max-w-none"
        />
        <ToggleGroup
          type="multiple"
          label="Search options"
          variant="expand"
          // All can be on at once, and their names do not fit then.
          hideLabels
          items={OPTIONS}
          value={options}
          onValueChange={setOptions}
        />
        {options.includes('replace') && (
          <div className="flex w-full items-end gap-2">
            <TextInput label="Replace with" hideLabel placeholder="Replace with" className="min-w-0 flex-1" value={replacement} onValueChange={setReplacement} />
            <Button size="sm" disabled={!query} onClick={() => void replaceAll()}>
              Replace All
            </Button>
          </div>
        )}
      </div>
      <p className="search-message" role="status">
        {message}
      </p>
      <Scrollbar autoHide label="Search results" className="fill">
        <List
          className="px-2 pb-2"
          value={paths.filter((p) => !closed.includes(p))}
          onValueChange={(open) => setClosed(paths.filter((p) => !open.includes(p)))}
          sections={byFile.map(([path, list]) => ({
            id: path,
            title: path,
            count: list!.length,
            content: list!.map((m) => (
              <button
                key={`${m.line}:${m.column}`}
                className="search-match"
                title={`${path}:${m.line}`}
                onClick={() => openText({ kind: 'file', path }, { line: m.line, column: m.column })}
              >
                {m.preview.trim()}
              </button>
            ))
          }))}
        />
      </Scrollbar>
    </div>
  )
}
