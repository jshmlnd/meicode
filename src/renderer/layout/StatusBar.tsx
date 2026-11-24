import { toggleCompletions } from '../agent/completions'
import { useChoice } from '../agent/models'
import { toggleLanguages, useLanguages } from '../lsp/manager'
import { pickBranch } from '../scm/git'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

export function StatusBar() {
  const git = useStore((s) => s.git)
  const cursor = useStore((s) => s.cursor)
  const languages = useLanguages()
  const completions = useChoice((s) => s.completionsOn)
  return (
    <footer className="status-bar">
      {git && (
        <button title="Switch Branch" aria-label={`Branch ${git.branch ?? 'detached'}`} onClick={() => void pickBranch()}>
          <Icon name="branch" /> {git.branch ?? 'detached'}
          {git.ahead > 0 && ` ↑${git.ahead}`}
          {git.behind > 0 && ` ↓${git.behind}`}
        </button>
      )}
      <span className="push">{cursor && `Ln ${cursor.line}, Col ${cursor.column}`}</span>
      {languages.seen && (
        <button title="Toggle Language Features" aria-pressed={!!languages.trusted} onClick={() => void toggleLanguages()}>
          Languages {languages.trusted ? 'on' : 'off'}
        </button>
      )}
      <button title="Toggle AI Completions" aria-pressed={completions} onClick={toggleCompletions}>
        Completions {completions ? 'on' : 'off'}
      </button>
    </footer>
  )
}
