import { useStore } from '../store'
import { askForCode, follow, leave, startSharing } from './share'
import { useShare } from './state'

function People() {
  const who = useShare((s) => s.who)
  const following = useShare((s) => s.following)
  return (
    <ul className="share-people" aria-label="People">
      {who.map((w) => (
        <li key={w.clientId}>
          <span className={`ls-dot ls-c${w.color}`} aria-hidden="true" />
          <span className="share-name">
            {w.name}
            {w.self && ' (you)'}
          </span>
          {!w.self && (
            <button className="push" aria-pressed={following === w.clientId} onClick={() => follow(following === w.clientId ? null : w.clientId)}>
              Follow
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

export function ShareView() {
  const s = useShare()
  const hasFolder = useStore((st) => !!st.root)
  const problem = s.error && (
    <p className="agent-error github-note" role="alert">
      {s.error}
    </p>
  )
  if (s.role === 'guest') {
    return (
      <div className="column share">
        {!s.error && (
          <p className="github-note" role="status">
            {s.busy ? 'Joining…' : s.ended ?? `Editing ${s.folder} with ${s.hostName}.`}
          </p>
        )}
        {problem}
        {!s.busy && !s.ended && !s.error && <People />}
        {!s.busy && !s.ended && (
          <button className="share-button" onClick={() => void leave()}>
            Leave
          </button>
        )}
      </div>
    )
  }
  if (s.role === 'host') {
    return (
      <div className="column share">
        <p className="github-note">Give this code to the people you want to work with. It stops working when you stop sharing.</p>
        <code className="share-code" aria-label="Session code">
          {s.code}
        </code>
        <People />
        <button className="share-button" onClick={() => void leave()}>
          Stop Sharing
        </button>
      </div>
    )
  }
  return (
    <div className="column share">
      {problem}
      <p className="github-note">Edit the same folder at the same time. You approve each person who joins.</p>
      <button className="primary share-button" disabled={!hasFolder || s.busy} onClick={() => void startSharing()}>
        Share This Folder
      </button>
      <button className="share-button" onClick={askForCode}>
        Join a Session…
      </button>
    </div>
  )
}
