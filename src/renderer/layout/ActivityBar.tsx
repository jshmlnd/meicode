import { ActivityBar as Bar } from '@/components/activity-bar'
import { useGuest } from '../liveshare/state'
import { type SideView, useStore } from '../store'
import { openWorkflow } from '../workflow/actions'
import { Icon } from '../ui/Icon'
import { morph } from '../ui/morph'

const ITEMS = [
  { id: 'explorer', label: 'Explorer', icon: <Icon name="files" /> },
  { id: 'search', label: 'Search', icon: <Icon name="search" /> },
  { id: 'scm', label: 'Source Control', icon: <Icon name="branch" /> },
  { id: 'debug', label: 'Run and Debug', icon: <Icon name="debug" /> },
  { id: 'github', label: 'GitHub', icon: <Icon name="github" /> },
  { id: 'share', label: 'LiveShare', icon: <Icon name="share" /> },
  { id: 'workflow', label: 'Workflow', icon: <Icon name="workflow" />, end: true },
  { id: 'right', label: 'AI, Notes and TODO (Ctrl+Alt+B)', icon: <Icon name="todo" /> }
]

/** What a guest of a LiveShare session can use: the host's files. */
export const GUEST_VIEWS: readonly string[] = ['explorer', 'share']
const GUEST_ITEMS = ITEMS.filter(({ id }) => GUEST_VIEWS.includes(id))

export function ActivityBar() {
  const guest = useGuest()
  const active = useStore((s) => s.sideView)
  const toggle = useStore((s) => s.toggleSideView)
  const toggleRight = useStore((s) => s.toggleRight)
  return (
    <Bar
      items={guest ? GUEST_ITEMS : ITEMS}
      value={active}
      onValueChange={(id) => {
        // The last two are actions: the marked view stays.
        if (id === 'workflow') openWorkflow()
        else if (id === 'right') morph(toggleRight)
        // Going from one view to another moves nothing.
        else if (id === null || !active) morph(() => toggle((id ?? active) as SideView))
        else toggle(id as SideView)
      }}
      variant="fill"
      color="var(--bg-active)"
      className="shrink-0 border-0 bg-transparent"
    />
  )
}
