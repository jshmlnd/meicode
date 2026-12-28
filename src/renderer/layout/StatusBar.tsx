import { StatusBar as Bar, type StatusItem } from '@/components/status-bar'
import { toggleCompletions } from '../agent/completions'
import { useChoice } from '../agent/models'
import { countProblems, useProblems } from '../lsp/problems'
import { toggleLanguages, useLanguages } from '../lsp/manager'
import { useShare } from '../liveshare/state'
import { pickBranch } from '../scm/git'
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
  const share = useShare((s) =>
    s.role === 'host' ? `Sharing ${s.code}` : s.role === 'guest' ? (s.ended || s.error ? 'Session ended' : s.busy ? 'Joining…' : `Live with ${s.hostName}`) : null
  )
  const items: StatusItem[] = []
  if (git) {
    const moved = (git.ahead > 0 ? ` ↑${git.ahead}` : '') + (git.behind > 0 ? ` ↓${git.behind}` : '')
    items.push({
      id: 'branch', label: (git.branch ?? 'detached') + moved, icon: <Icon name="branch" />, hint: 'Switch branch', onSelect: () => void pickBranch()
    })
  }
  if (languages.seen) {
    const { errors, warnings } = countProblems(problems)
    items.push({
      id: 'problems', label: `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`, tone: errors ? 'bad' : warnings ? 'warn' : 'good',
      hint: 'Show problems', onSelect: () => useStore.getState().showPanel('problems')
    })
  }
  if (share) items.push({ id: 'share', label: share, icon: <Icon name="share" />, hint: 'Show LiveShare', onSelect: () => useStore.getState().showSideView('share') })
  if (cursor) items.push({ id: 'cursor', label: `Ln ${cursor.line}, Col ${cursor.column}`, end: true })
  if (languages.seen) {
    items.push({
      id: 'languages', label: `Languages ${languages.trusted ? 'on' : 'off'}`, hint: 'Toggle language features', onSelect: () => void toggleLanguages(), end: true
    })
  }
  items.push({
    id: 'completions', label: `Completions ${completions ? 'on' : 'off'}`, hint: 'Toggle AI completions', onSelect: toggleCompletions, end: true
  })
  return <Bar variant="islands" items={items} className="h-9 shrink-0 px-1.5" />
}
