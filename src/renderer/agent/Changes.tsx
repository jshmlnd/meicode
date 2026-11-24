import { open } from '../editor/actions'
import { useAgent } from './state'
import { revert } from './restore'

const SHOWN = 200
const LETTERS = { added: 'A', modified: 'M', deleted: 'D' }

/** What the latest run left different. */
export function Changes() {
  const changes = useAgent((s) => s.changes)
  if (!changes || changes.files.length === 0) return null
  const { checkpoint, files } = changes
  return (
    <section className="agent-changes" aria-label="Changed files">
      <strong>{files.length === 1 ? '1 file changed' : `${files.length} files changed`}</strong>
      <ul>
        {files.slice(0, SHOWN).map(({ path, status }) => (
          <li key={path} className="scm-row">
            <button
              className="scm-file"
              title={path}
              aria-label={`Review ${path}`}
              onClick={() => open({ kind: 'diff', path, staged: false, checkpoint })}
            >
              {path}
            </button>
            <span className={`code-${LETTERS[status]}`} title={status}>
              {LETTERS[status]}
            </span>
            <button aria-label={`Revert ${path}`} onClick={() => void revert(checkpoint, path)}>
              Revert
            </button>
          </li>
        ))}
      </ul>
      {files.length > SHOWN && <p className="empty">and {files.length - SHOWN} more</p>}
    </section>
  )
}
