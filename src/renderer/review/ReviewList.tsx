import { Button } from '@/components/button'
import { List } from '@/components/list'
import { type Problem, ProblemsPanel } from '@/components/problems-panel'
import { fix, openFinding } from './open'
import { clearReview, dismiss, STATUS, stopReview, useReview } from './state'

/** The latest review, in Source Control. */
export function ReviewList() {
  const { findings, notReviewed, gone, running, status, notice, error } = useReview()
  if (!running && findings.length === 0 && !notice && !error && notReviewed.length === 0) return null
  const of = (p: Problem) => findings.find((f) => f.id === p.id)!
  return (
    <ProblemsPanel
      size="sm"
      title="Review"
      className="max-h-[60%] shrink-0 rounded-none border-x-0 border-b-0 bg-transparent"
      emptyLabel=""
      problems={findings.map((f) => ({
        id: f.id, file: f.path, line: f.line, message: f.title, severity: STATUS[f.severity], fixable: f.state === 'open',
        source: [f.state === 'sent' && 'handed to the agent', gone.includes(f.id) && 'its line was changed'].filter(Boolean).join(' · ')
      }))}
      onSelect={(p) => void openFinding(of(p))}
      onFix={(p) => void fix(of(p))}
      onDismiss={(p) => dismiss(p.id)}
      actions={
        <Button variant="outline" size="sm" onClick={running ? stopReview : clearReview}>
          {running ? 'Stop' : 'Clear'}
        </Button>
      }
    >
      {(status || notice || error || notReviewed.length > 0) && (
        <div className="flex max-h-40 shrink-0 flex-col gap-2 overflow-y-auto px-3.5 pt-3 pb-1 wrap-anywhere text-muted-foreground">
          {status && <p role="status">{status}</p>}
          {notice && <p>{notice}</p>}
          {error && (
            <p className="agent-error" role="alert">
              {error}
            </p>
          )}
          {notReviewed.length > 0 && (
            <List
              sections={[
                {
                  id: 'left', title: `${notReviewed.length} ${notReviewed.length === 1 ? 'file' : 'files'} not reviewed`,
                  content: notReviewed.map(({ path, why }) => (
                    <p key={path}>
                      {path} <small>{why}</small>
                    </p>
                  ))
                }
              ]}
            />
          )}
        </div>
      )}
    </ProblemsPanel>
  )
}
