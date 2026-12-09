import { useGuest } from '../liveshare/state'
import { type SideView, useStore } from '../store'
import { openWorkflow } from '../workflow/actions'
import { Icon, type IconName } from '../ui/Icon'

const VIEWS: [SideView, string, IconName][] = [
  ['explorer', 'Explorer', 'files'],
  ['search', 'Search', 'search'],
  ['scm', 'Source Control', 'branch'],
  ['debug', 'Run and Debug', 'bug'],
  ['extensions', 'Extensions', 'extensions'],
  ['github', 'GitHub', 'github'],
  ['share', 'LiveShare', 'share']
]
/** What a guest can use: the host's files. */
const GUEST_VIEWS: SideView[] = ['explorer', 'share']

export function ActivityBar() {
  const active = useStore((s) => s.sideView)
  const toggle = useStore((s) => s.toggleSideView)
  const rightOpen = useStore((s) => s.rightOpen)
  const toggleRight = useStore((s) => s.toggleRight)
  const guest = useGuest()
  return (
    <nav className="activity-bar" aria-label="Views">
      {VIEWS.filter(([id]) => !guest || GUEST_VIEWS.includes(id)).map(([id, title, icon]) => (
        <button key={id} title={title} aria-label={title} aria-pressed={active === id} onClick={() => toggle(id)}>
          <Icon name={icon} />
        </button>
      ))}
      {!guest && (
        <>
          <button className="last" title="Workflow" aria-label="Workflow" onClick={openWorkflow}>
            <Icon name="workflow" />
          </button>
          <button
            title="AI, Notes and TODO (Ctrl+Alt+B)"
            aria-label="AI, Notes and TODO"
            aria-pressed={rightOpen}
            onClick={toggleRight}
          >
            <Icon name="todo" />
          </button>
        </>
      )}
    </nav>
  )
}
