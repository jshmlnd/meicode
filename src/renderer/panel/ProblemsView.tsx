import { useMemo } from 'react'
import { type Problem, ProblemsPanel } from '@/components/problems-panel'
import { openText } from '../editor/actions'
import { allProblems, useProblems } from '../lsp/problems'

const SHOWN = 1000
/** By LSP's severities, which start at 1. */
const SEVERITIES = ['error', 'error', 'warning', 'info', 'info'] as const

export function ProblemsView() {
  const found = useProblems()
  const all = useMemo(() => allProblems(found), [found])
  const problems = all.slice(0, SHOWN).map(({ path, diagnostic: d }, i): Problem => ({
    id: String(i), file: path, line: d.range.start.line + 1, column: d.range.start.character + 1,
    message: typeof d.message === 'string' ? d.message : (d.message as { value: string }).value,
    severity: SEVERITIES[d.severity ?? 1] ?? 'info',
    source: [d.source, d.code].filter((s) => s !== undefined).join(' ')
  }))
  return (
    <ProblemsPanel
      size="sm"
      title={all.length > SHOWN ? `The first ${SHOWN} of ${all.length} problems` : undefined}
      problems={problems}
      onSelect={(p) => openText({ kind: 'file', path: p.file }, { line: p.line, column: p.column! })}
      emptyLabel="No problems have been detected in the workspace."
      className="h-full rounded-none border-0 bg-transparent"
    />
  )
}
