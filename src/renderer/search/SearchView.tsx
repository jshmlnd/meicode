import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import type { SearchMatch } from '../../shared/api'
import { openText } from '../editor/actions'
import { errorText } from '../errors'
import { useStore } from '../store'

const INPUT_ID = 'search-input'
const MAX = 2000

export function showSearch(): void {
  useStore.getState().showSideView('search')
  // The view is still hidden until React renders the change.
  requestAnimationFrame(() => (document.getElementById(INPUT_ID) as HTMLInputElement | null)?.select())
}

/** Lists places like the results of a search. */
export function showMatches(title: string, matches: SearchMatch[]): void {
  useStore.setState({ found: { title, matches } })
  useStore.getState().showSideView('search')
}

export function SearchView() {
  const [query, setQuery] = useState('')
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [matches, setMatches] = useState<SearchMatch[]>()
  const [message, setMessage] = useState<string>()
  const latest = useRef(0)
  const byFile = useMemo(() => Object.entries(Object.groupBy(matches ?? [], (m) => m.path)), [matches])

  const found = useStore((s) => s.found)
  useEffect(() => {
    if (!found) return
    latest.current++
    setMatches(found.matches)
    setMessage(found.title)
  }, [found])

  const run = async (e: FormEvent) => {
    e.preventDefault()
    if (!query) return
    const id = ++latest.current
    setMessage('Searching…')
    try {
      const found = await window.meicode.search.text(query, { regex, caseSensitive })
      // A slower, older search must not replace a newer one.
      if (id !== latest.current) return
      setMatches(found)
      setMessage(
        found.length === 0 ? 'No results' : found.length >= MAX ? `Showing first ${MAX} results` : `${found.length} result${found.length === 1 ? '' : 's'}`
      )
    } catch (err) {
      if (id !== latest.current) return
      setMatches(undefined)
      setMessage(errorText(err))
    }
  }

  return (
    <div className="column">
      <form className="search-form" onSubmit={(e) => void run(e)}>
        <input
          id={INPUT_ID}
          aria-label="Search"
          placeholder="Search (Enter)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" title="Match Case" aria-label="Match case" aria-pressed={caseSensitive} onClick={() => setCaseSensitive(!caseSensitive)}>
          Aa
        </button>
        <button type="button" title="Use Regular Expression" aria-label="Use regular expression" aria-pressed={regex} onClick={() => setRegex(!regex)}>
          .*
        </button>
      </form>
      <p className="search-message" role="status">
        {message}
      </p>
      <ThinScrollbar label="Search results" className="fill">
        {byFile.map(([path, list]) => (
          <details key={path} open className="search-file">
            <summary title={path}>
              {path} <kbd>{list!.length}</kbd>
            </summary>
            {list!.map((m) => (
              <button
                key={`${m.line}:${m.column}`}
                className="search-match"
                title={`${path}:${m.line}`}
                onClick={() => openText({ kind: 'file', path }, { line: m.line, column: m.column })}
              >
                {m.preview.trim()}
              </button>
            ))}
          </details>
        ))}
      </ThinScrollbar>
    </div>
  )
}
