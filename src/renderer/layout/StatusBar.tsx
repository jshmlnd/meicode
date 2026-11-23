import { pickBranch } from '../scm/git'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

export function StatusBar() {
  const git = useStore((s) => s.git)
  const cursor = useStore((s) => s.cursor)
  return (
    <footer className="status-bar">
      {git && (
        <button title="Switch Branch" aria-label={`Branch ${git.branch ?? 'detached'}`} onClick={() => void pickBranch()}>
          <Icon name="branch" /> {git.branch ?? 'detached'}
          {git.ahead > 0 && ` ↑${git.ahead}`}
          {git.behind > 0 && ` ↓${git.behind}`}
        </button>
      )}
      {cursor && (
        <span className="push">
          Ln {cursor.line}, Col {cursor.column}
        </span>
      )}
    </footer>
  )
}
