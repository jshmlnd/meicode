import { Alert } from '@/components/alert'
import { Button } from '@/components/button'
import type { Finding } from './findings'
import { fix } from './open'
import { dismiss, STATUS, useReview } from './state'

/** What a finding says is only text: it comes from a model that read code anyone may have written. */
export function Comment({ finding: { id } }: { finding: Finding }) {
  const f = useReview((s) => s.findings.find((other) => other.id === id))
  if (!f) return null
  return (
    <Alert
      variant="bar"
      role="note"
      label={`Review: ${f.title}`}
      className="rounded-xl p-3 pl-4"
      status={STATUS[f.severity]}
      title={<span className="wrap-anywhere">{f.title}</span>}
      onDismiss={() => dismiss(f.id)}
      action={
        f.state === 'sent' ? (
          <small className="text-muted-foreground">Handed to the agent</small>
        ) : (
          <Button size="sm" onClick={() => void fix(f)}>
            Fix
          </Button>
        )
      }
    >
      {f.detail && <p className="wrap-anywhere whitespace-pre-wrap">{f.detail}</p>}
    </Alert>
  )
}
