import { type ReactNode, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import type { Run } from '../../shared/github'
import { open } from '../editor/actions'
import { useStore } from '../store'
import { CreatePull } from './CreatePull'
import { cancelSignIn, refreshGitHub, signIn, useGitHub } from './github'

/** In the owner's browser. */
const browse = (url: string) => void window.open(url)

const STATES: Record<Run['state'], string> = { running: 'Running', ok: 'Passed', failed: 'Failed', other: 'Ended' }

export function GitHubView() {
  const { signedIn, repo, configured, signing, overview, error, busy } = useGitHub()
  const branch = useStore((s) => s.git?.branch)
  const [creating, setCreating] = useState(false)
  const problem = error && (
    <p className="agent-error github-note" role="alert">
      {error}
    </p>
  )
  if (!signedIn) {
    return (
      <div className="github-note">
        {problem}
        {signing ? <Code {...signing} /> : configured ? <SignIn /> : <Setup />}
      </div>
    )
  }
  const mine = (head: string) => Number(head === branch)
  return (
    <div className="column">
      <div className="view-actions">
        <strong>{overview ? overview.login : 'Signed in'}</strong>
        <button className="push" disabled={busy} onClick={() => void refreshGitHub()}>
          Refresh
        </button>
        <button onClick={() => void window.meicode.github.signOut()}>Sign Out</button>
      </div>
      {problem}
      {!repo && <p className="empty">The remote origin is not on github.com.</p>}
      {repo && !overview && busy && <p className="empty">Loading…</p>}
      {repo && branch && !creating && (
        <button className="primary publish" onClick={() => setCreating(true)}>
          Create Pull Request…
        </button>
      )}
      {repo && creating && <CreatePull key={branch} onDone={() => setCreating(false)} />}
      {overview && (
        <ThinScrollbar label="GitHub" className="fill">
          <List title="Pull Requests" none="No open pull requests">
            {overview.pulls.toSorted((a, b) => mine(b.head) - mine(a.head)).map((p) => (
              <button key={p.number} className="github-row" onClick={() => browse(p.url)}>
                <span>
                  #{p.number} {p.title}
                </span>
                <small>
                  {p.draft && 'Draft · '}
                  {p.head} → {p.base} · {p.author}
                </small>
              </button>
            ))}
          </List>
          <List title="Issues" none="No open issues">
            {overview.issues.map((i) => (
              <button key={i.number} className="github-row" onClick={() => browse(i.url)}>
                <span>
                  #{i.number} {i.title}
                </span>
                <small>{i.author}</small>
              </button>
            ))}
          </List>
          <List title="Actions" none="No runs">
            {overview.runs.map((r) => (
              <button key={r.url} className="github-row" onClick={() => browse(r.url)}>
                <span>{r.title || r.name}</span>
                <small>
                  <span className={`run-${r.state}`}>{STATES[r.state]}</span> · {r.name} · {r.branch}
                </small>
              </button>
            ))}
          </List>
        </ThinScrollbar>
      )}
    </div>
  )
}

function List({ title, none, children }: { title: string; none: string; children: ReactNode[] }) {
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children.length === 0 ? <p className="empty">{none}</p> : children}
    </section>
  )
}

function Setup() {
  return (
    <>
      <p>
        To sign in, register an OAuth App on GitHub (Settings, Developer settings, OAuth Apps) with Device Flow on, and put its
        Client ID in the setting <code>github.clientId</code>. It is not a secret.
      </p>
      <button className="primary" onClick={() => open({ kind: 'settings' })}>
        Open Settings
      </button>
    </>
  )
}

function SignIn() {
  return (
    <>
      <p>See pull requests, issues and Actions runs, and open pull requests. meicode asks for access to your repositories.</p>
      <button className="primary" onClick={() => void signIn()}>
        Sign In
      </button>
    </>
  )
}

function Code({ code, url }: { code: string; url: string }) {
  return (
    <>
      <p>Enter this code on GitHub:</p>
      <output className="github-code">{code}</output>
      <button
        className="primary"
        onClick={() => {
          void navigator.clipboard.writeText(code).catch(() => {})
          browse(url)
        }}
      >
        Copy Code and Open GitHub
      </button>
      <button onClick={cancelSignIn}>Cancel</button>
    </>
  )
}
