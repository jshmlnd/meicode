import { type ReactNode, useState } from 'react'
import { LogOut, RefreshCw } from 'lucide-react'
import { Button } from '@/components/button'
import { EmptyState } from '@/components/empty-state'
import { List } from '@/components/list'
import { Scrollbar } from '@/components/scrollbar'
import { Tooltip } from '@/components/tooltip'
import type { Run } from '../../shared/github'
import { openSettings } from '../settings/open'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { CreatePull } from './CreatePull'
import { cancelSignIn, refreshGitHub, signIn, useGitHub } from './github'

/** In the owner's browser. */
const browse = (url: string) => void window.open(url)

const STATES: Record<Run['state'], string> = { running: 'Running', ok: 'Passed', failed: 'Failed', other: 'Ended' }

export function GitHubView() {
  const { signedIn, repo, configured, signing, overview, error, busy } = useGitHub()
  const branch = useStore((s) => s.git?.branch)
  const [creating, setCreating] = useState(false)
  const [closed, setClosed] = useState<string[]>([])
  const problem = error && (
    <p className="agent-error px-3" role="alert">
      {error}
    </p>
  )
  if (!signedIn) {
    return (
      <Scrollbar autoHide label="GitHub" className="fill">
        {problem}
        {signing ? <Code {...signing} /> : configured ? <SignIn /> : <Setup />}
      </Scrollbar>
    )
  }
  const mine = (head: string) => Number(head === branch)
  const sections = overview && [
    {
      id: 'pulls', title: 'Pull Requests', none: 'No open pull requests',
      rows: overview.pulls.toSorted((a, b) => mine(b.head) - mine(a.head)).map((p) => (
        <Row key={p.number} url={p.url} title={`#${p.number} ${p.title}`}>
          {p.draft && 'Draft · '}
          {p.head} → {p.base} · {p.author}
        </Row>
      ))
    },
    {
      id: 'issues', title: 'Issues', none: 'No open issues',
      rows: overview.issues.map((i) => (
        <Row key={i.number} url={i.url} title={`#${i.number} ${i.title}`}>
          {i.author}
        </Row>
      ))
    },
    {
      id: 'runs', title: 'Actions', none: 'No runs',
      rows: overview.runs.map((r) => (
        <Row key={r.url} url={r.url} title={r.title || r.name}>
          <span className={`run-${r.state}`}>{STATES[r.state]}</span> · {r.name} · {r.branch}
        </Row>
      ))
    }
  ]
  return (
    <div className="column">
      <div className="flex shrink-0 items-center gap-1 px-3 pb-2">
        <strong className="min-w-0 flex-1 truncate font-medium">{overview ? overview.login : 'Signed in'}</strong>
        <Tooltip label="Refresh">
          <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Refresh" disabled={busy} onClick={() => void refreshGitHub()}>
            <RefreshCw />
          </Button>
        </Tooltip>
        <Tooltip label="Sign Out">
          <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Sign Out" onClick={() => void window.meicode.github.signOut()}>
            <LogOut />
          </Button>
        </Tooltip>
      </div>
      {problem}
      {!repo && <p className="empty">The remote origin is not on github.com.</p>}
      {repo && !overview && busy && <p className="empty">Loading…</p>}
      <Scrollbar autoHide label="GitHub" className="fill">
        {repo && branch && !creating && (
          <div className="px-3 pb-3">
            <Button size="sm" className="w-full" onClick={() => setCreating(true)}>
              Create Pull Request…
            </Button>
          </div>
        )}
        {repo && creating && <CreatePull key={branch} onDone={() => setCreating(false)} />}
        {sections && (
          <List
            className="px-2 pb-2"
            value={sections.map((s) => s.id).filter((id) => !closed.includes(id))}
            onValueChange={(open) => setClosed(sections.map((s) => s.id).filter((id) => !open.includes(id)))}
            sections={sections.map(({ id, title, none, rows }) => ({
              id, title, count: rows.length,
              content: <div className="-ml-7">{rows.length > 0 ? rows : <p className="px-2 text-muted-foreground">{none}</p>}</div>
            }))}
          />
        )}
      </Scrollbar>
    </div>
  )
}

function Row({ url, title, children }: { url: string; title: string; children: ReactNode }) {
  return (
    <button className="github-row" title={title} onClick={() => browse(url)}>
      <span>{title}</span>
      <small>{children}</small>
    </button>
  )
}

function Setup() {
  return (
    <EmptyState
      variant="stack"
      size="sm"
      color="var(--bg-active)"
      icon={<Icon name="github" />}
      title="Connect to GitHub"
      description={
        <>
          Register an OAuth App on GitHub (Settings, Developer settings, OAuth Apps) with Device Flow on, and put its Client ID in the setting{' '}
          <code>github.clientId</code>. It is not a secret.
        </>
      }
    >
      <Button size="sm" onClick={() => openSettings('preferences')}>
        Open Settings
      </Button>
    </EmptyState>
  )
}

function SignIn() {
  return (
    <EmptyState
      variant="stack"
      size="sm"
      color="var(--bg-active)"
      icon={<Icon name="github" />}
      title="Sign in to GitHub"
      description="See pull requests, issues and Actions runs, and open pull requests. Meicode asks for access to your repositories."
    >
      <Button size="sm" onClick={() => void signIn()}>
        Sign In
      </Button>
    </EmptyState>
  )
}

function Code({ code, url }: { code: string; url: string }) {
  return (
    <EmptyState
      variant="stack"
      size="sm"
      color="var(--bg-active)"
      icon={<Icon name="github" />}
      title="Enter this code on GitHub"
      description={<output className="my-1 block font-mono text-2xl tracking-widest text-foreground select-text">{code}</output>}
    >
      <Button
        size="sm"
        onClick={() => {
          void navigator.clipboard.writeText(code).catch(() => {})
          browse(url)
        }}
      >
        Copy Code and Open GitHub
      </Button>
      <Button size="sm" variant="ghost" onClick={cancelSignIn}>
        Cancel
      </Button>
    </EmptyState>
  )
}
