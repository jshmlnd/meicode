import type { Finding } from './findings'
import { fix } from './open'
import { dismiss, useReview } from './state'

/** What a finding says is only text: it comes from a model that read code anyone may have written. */
export function Comment({ finding: { id } }: { finding: Finding }) {
  const f = useReview((s) => s.findings.find((other) => other.id === id))
  if (!f) return null
  return (
    <div className="finding" role="note" aria-label={`Review: ${f.title}`}>
      <p>
        <strong className={`review-${f.severity}`}>{f.severity}</strong> <strong>{f.title}</strong>
      </p>
      {f.detail && <p>{f.detail}</p>}
      <div className="extension-actions">
        {f.state === 'sent' ? (
          <small>Handed to the agent</small>
        ) : (
          <button className="primary" onClick={() => void fix(f)}>
            Fix
          </button>
        )}
        <button onClick={() => dismiss(f.id)}>Dismiss</button>
      </div>
    </div>
  )
}
