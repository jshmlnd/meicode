import { type SideView, useStore } from '../store'
import { Icon, type IconName } from '../ui/Icon'

const VIEWS: [SideView, string, IconName][] = [
  ['explorer', 'Explorer', 'files'],
  ['search', 'Search', 'search'],
  ['scm', 'Source Control', 'branch']
]

export function ActivityBar() {
  const active = useStore((s) => s.sideView)
  const toggle = useStore((s) => s.toggleSideView)
  return (
    <nav className="activity-bar" aria-label="Views">
      {VIEWS.map(([id, title, icon]) => (
        <button key={id} title={title} aria-label={title} aria-pressed={active === id} onClick={() => toggle(id)}>
          <Icon name={icon} />
        </button>
      ))}
    </nav>
  )
}
