import { type SideView, useStore } from '../store'

const VIEWS: [SideView, string, string][] = [
  ['explorer', 'Explorer', 'M4 4h6l2 2h8v14H4z'],
  ['search', 'Search', 'M10 4a6 6 0 1 0 0 12a6 6 0 0 0 0-12M14.5 14.5L20 20'],
  ['scm', 'Source Control', 'M7 8v8M7 8a2 2 0 1 0 0-4a2 2 0 0 0 0 4M7 20a2 2 0 1 0 0-4a2 2 0 0 0 0 4M17 10a2 2 0 1 0 0-4a2 2 0 0 0 0 4M17 10c0 4-4 4-10 6']
]

export function ActivityBar() {
  const active = useStore((s) => s.sideView)
  const toggle = useStore((s) => s.toggleSideView)
  return (
    <nav className="activity-bar" aria-label="Views">
      {VIEWS.map(([id, title, path]) => (
        <button key={id} title={title} aria-label={title} aria-pressed={active === id} onClick={() => toggle(id)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={path} />
          </svg>
        </button>
      ))}
    </nav>
  )
}
