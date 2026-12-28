import { StatusBar as Bar, type StatusItem } from '@/components/status-bar'
import { toggleCompletions } from '../agent/completions'
import { useChoice } from '../agent/models'
import { pickBranch } from '../scm/git'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

export function StatusBar() {
  const git = useStore((s) => s.git)
  const cursor = useStore((s) => s.cursor)
  const completions = useChoice((s) => s.completionsOn)
  const items: StatusItem[] = []
  if (git) {
    const moved = (git.ahead > 0 ? ` ↑${git.ahead}` : '') + (git.behind > 0 ? ` ↓${git.behind}` : '')
    items.push({
      id: 'branch', label: (git.branch ?? 'detached') + moved, icon: <Icon name="branch" />, hint: 'Switch branch', onSelect: () => void pickBranch()
    })
  }
  if (cursor) items.push({ id: 'cursor', label: `Ln ${cursor.line}, Col ${cursor.column}`, end: true })
  items.push({
    id: 'completions', label: `Completions ${completions ? 'on' : 'off'}`, hint: 'Toggle AI completions', onSelect: toggleCompletions, end: true
  })
  return <Bar variant="islands" items={items} className="h-9 shrink-0 px-1.5" />
}
