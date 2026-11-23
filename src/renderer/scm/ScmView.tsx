import { useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import type { GitFileStatus } from '../../shared/api'
import { open } from '../editor/actions'
import { useStore } from '../store'
import { attempt, isChanged, isStaged, popStash, publish, pull, push, report, stash } from './git'

export function ScmView() {
  const git = useStore((s) => s.git)
  const error = useStore((s) => s.gitError)
  const busy = useStore((s) => s.gitBusy)
  const needsPublish = useStore((s) => s.needsPublish)
  const [message, setMessage] = useState('')
  if (error) return <p className="empty">{error}</p>
  if (!git) return <p className="empty">This folder is not a git repository.</p>

  const staged = git.files.filter(isStaged)
  const changed = git.files.filter(isChanged)
  const canCommit = staged.length > 0 && message.trim() !== '' && !busy
  const commit = async () => {
    if (canCommit && (await report('Commit', () => window.meicode.git.commit(message)))) setMessage('')
  }

  return (
    <div className="column">
      <div className="view-actions">
        {(
          [
            ['Pull', pull],
            ['Push', push],
            ['Stash', stash],
            ['Pop Stash', popStash]
          ] as const
        ).map(([label, run]) => (
          <button key={label} disabled={!!busy} onClick={() => void run()}>
            {label}
          </button>
        ))}
      </div>
      {needsPublish && (
        <button className="primary publish" disabled={!!busy} onClick={() => void publish()}>
          Publish Branch
        </button>
      )}
      <div className="commit-box">
        <textarea
          aria-label="Commit message"
          placeholder="Message (Ctrl+Enter to commit)"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => e.ctrlKey && e.key === 'Enter' && void commit()}
        />
        <button className="primary" disabled={!canCommit} onClick={() => void commit()}>
          {busy ? `${busy}…` : 'Commit'}
        </button>
      </div>
      <ThinScrollbar label="Changes" className="fill">
        {staged.length > 0 && (
          <FileGroup
            title="Staged Changes"
            files={staged}
            staged
            action="Unstage"
            run={(paths) => attempt('Unstage', () => window.meicode.git.unstage(paths))}
          />
        )}
        <FileGroup
          title="Changes"
          files={changed}
          staged={false}
          action="Stage"
          run={(paths) => attempt('Stage', () => window.meicode.git.stage(paths))}
        />
      </ThinScrollbar>
    </div>
  )
}

function FileGroup(props: {
  title: string
  files: GitFileStatus[]
  staged: boolean
  action: 'Stage' | 'Unstage'
  run: (paths: string[]) => Promise<void>
}) {
  const { title, files, staged, action, run } = props
  const sign = action === 'Stage' ? '+' : '−'
  // Both sides of a rename move together.
  const pathsOf = (f: GitFileStatus) => (f.origPath && staged ? [f.path, f.origPath] : [f.path])
  return (
    <section aria-label={title}>
      <header className="scm-row">
        <strong>{title}</strong>
        <kbd>{files.length}</kbd>
        {files.length > 0 && (
          <button className="push" title={`${action} All`} aria-label={`${action} all`} onClick={() => void run(files.flatMap(pathsOf))}>
            {sign}
          </button>
        )}
      </header>
      {files.map((f) => {
        const code = staged ? f.index : f.worktree
        return (
          <div key={f.path} className="scm-row">
            <button className="scm-file" title={f.path} onClick={() => open({ kind: 'diff', path: f.path, staged })}>
              {f.path}
            </button>
            <button title={action} aria-label={`${action} ${f.path}`} onClick={() => void run(pathsOf(f))}>
              {sign}
            </button>
            <span className={`code code-${code}`}>{code === '?' ? 'U' : code === 'U' ? '!' : code}</span>
          </div>
        )
      })}
    </section>
  )
}
