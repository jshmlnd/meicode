import { ProblemsPanel } from '@/components/problems-panel'

// shortcut: nothing in meicode checks code yet, so the list is empty. Pass the problems here once something does.
export function ProblemsView() {
  return <ProblemsPanel size="sm" problems={[]} emptyLabel="No problems have been detected in the workspace." className="h-full rounded-none border-0 bg-transparent" />
}
