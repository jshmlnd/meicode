import { fix, openFinding } from './open'
import { clearReview, dismiss, stopReview, useReview } from './state'

/** The latest review, in Source Control. */
export function ReviewList() {
  const { findings, notReviewed, gone, running, status, notice, error } = useReview()
  if (!running && findings.length === 0 && !notice && !error && notReviewed.length === 0) return null
  return (
    <section aria-label="Review">
      <header className="scm-row">
        <strong>Review</strong>
        <kbd>{findings.length}</kbd>
        <button className="push" onClick={running ? stopReview : clearReview}>
          {running ? 'Stop' : 'Clear'}
        </button>
      </header>
      {status && <p className="review-note" role="status">{status}</p>}
      {notice && <p className="review-note">{notice}</p>}
      {error && (
        <p className="agent-error review-note" role="alert">
          {error}
        </p>
      )}
      {findings.map((f) => (
        <div key={f.id} className="review-row">
          <button className="review-open" title={`${f.path}:${f.line}`} onClick={() => void openFinding(f)}>
            <span>
              <strong className={`review-${f.severity}`}>{f.severity}</strong> {f.title}
            </span>
            <small>
              {f.path}:{f.line}
              {f.state === 'sent' && ' · handed to the agent'}
              {gone.includes(f.id) && ' · its line was changed'}
            </small>
          </button>
          {f.state === 'open' && (
            <button aria-label={`Fix ${f.title}`} onClick={() => void fix(f)}>
              Fix
            </button>
          )}
          <button aria-label={`Dismiss ${f.title}`} title="Dismiss" onClick={() => dismiss(f.id)}>
            ×
          </button>
        </div>
      ))}
      {notReviewed.length > 0 && (
        <details className="review-note">
          <summary>
            {notReviewed.length} {notReviewed.length === 1 ? 'file' : 'files'} not reviewed
          </summary>
          {notReviewed.map(({ path, why }) => (
            <div key={path}>
              {path} <small>{why}</small>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
