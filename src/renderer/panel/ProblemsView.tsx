import { useMemo } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { openText } from '../editor/actions'
import { allProblems, useProblems } from '../lsp/problems'

const SHOWN = 1000
const NAMES = ['', 'Error', 'Warning', 'Info', 'Hint']

export function ProblemsView() {
  const problems = useProblems()
  const list = useMemo(() => allProblems(problems), [problems])
  if (list.length === 0) return <p className="empty">No problems have been detected in the workspace.</p>
  const byFile = Object.entries(Object.groupBy(list.slice(0, SHOWN), (p) => p.path))
  return (
    <ThinScrollbar label="Problems" className="fill problems">
      {byFile.map(([path, found]) => (
        <details key={path} open className="search-file">
          <summary title={path}>
            {path} <kbd>{found!.length}</kbd>
          </summary>
          {found!.map(({ diagnostic: d }, i) => (
            <button
              key={i}
              className="search-match problem"
              title={text(d.message)}
              onClick={() => openText({ kind: 'file', path }, { line: d.range.start.line + 1, column: d.range.start.character + 1 })}
            >
              <strong className={`problem-${d.severity ?? 1}`}>{NAMES[d.severity ?? 1]}</strong> {text(d.message)}{' '}
              <small>
                {d.source} {d.code} [{d.range.start.line + 1}, {d.range.start.character + 1}]
              </small>
            </button>
          ))}
        </details>
      ))}
      {list.length > SHOWN && <p className="empty">and {list.length - SHOWN} more</p>}
    </ThinScrollbar>
  )
}

const text = (message: string | { value: string }) => (typeof message === 'string' ? message : message.value)
