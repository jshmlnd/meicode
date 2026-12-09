import { toggleCompletions } from '../agent/completions'
import { useChoice } from '../agent/models'
import { countProblems, useProblems } from '../lsp/problems'
import { toggleLanguages, useLanguages } from '../lsp/manager'
import { pickBranch } from '../scm/git'
import { useDebug } from '../debug/state'
import { useShare } from '../liveshare/state'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

export function StatusBar() {
  const git = useStore((s) => s.git)
  const cursor = useStore((s) => s.cursor)
  const languages = useLanguages()
  const problems = useProblems()
  const { errors, warnings } = countProblems(problems)
  const counted = `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`
  const completions = useChoice((s) => s.completionsOn)
  const share = useShare((s) => (s.role === 'host' ? `Sharing ${s.code}` : s.role === 'guest' ? (s.ended ? 'Session ended' : s.busy ? 'Joining…' : `Live with ${s.hostName}`) : null))
  const debugging = useDebug((s) => (s.status === 'off' ? null : `${s.name} (${s.status})`))
  return (
    <footer className="status-bar">
      {git && (
        <button title="Switch Branch" aria-label={`Branch ${git.branch ?? 'detached'}`} onClick={() => void pickBranch()}>
          <Icon name="branch" /> {git.branch ?? 'detached'}
          {git.ahead > 0 && ` ↑${git.ahead}`}
          {git.behind > 0 && ` ↓${git.behind}`}
        </button>
      )}
      {languages.seen && (
        <button title="Show Problems" onClick={() => useStore.getState().showPanel('problems')}>
          {counted}
        </button>
      )}
      {share && (
        <button title="Show LiveShare" onClick={() => useStore.getState().showSideView('share')}>
          <Icon name="share" /> {share}
        </button>
      )}
      {debugging && (
        <button title="Show Run and Debug" onClick={() => useStore.getState().showSideView('debug')}>
          Debugging: {debugging}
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
