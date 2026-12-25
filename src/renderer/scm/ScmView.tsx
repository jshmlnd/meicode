import { useState } from 'react'
import { Button } from '@/components/button'
import { List } from '@/components/list'
import { MultiLineTextField } from '@/components/multi-line-text-field'
import { Scrollbar } from '@/components/scrollbar'
import type { GitFileStatus } from '../../shared/api'
import { open } from '../editor/actions'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { attempt, cancel, isChanged, isConflict, isStaged, publish, report } from './git'

export function ScmView() {
  const git = useStore((s) => s.git)
  const error = useStore((s) => s.gitError)
  const busy = useStore((s) => s.gitBusy)
  const needsPublish = useStore((s) => s.needsPublish)
  const [message, setMessage] = useState('')
  if (error) return <p className="empty">{error}</p>
  if (!git) return <p className="empty">This folder is not a git repository.</p>

  const staged = git.files.filter(isStaged)
  const conflicts = git.files.filter(isConflict)
  const changed = git.files.filter(isChanged)
  const canCommit = staged.length > 0 && message.trim() !== '' && !busy
  const commit = async () => {
    if (!canCommit || !(await report('Commit', () => window.meicode.git.commit(message)))) return
    // Steps can take a while; the next message may already be there.
    setMessage((now) => (now === message ? '' : now))
  }

  const sections = [
    {
      id: 'conflicts',
      title: 'Merge Conflicts',
      count: conflicts.length,
      content: conflicts.map((f) => (
        <div key={f.path} className="scm-row">
          <button className="scm-file" title={f.path} onClick={() => open({ kind: 'file', path: f.path })}>
            {f.path}
          </button>
          <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => void resolve(f.path)}>
            Mark Resolved
          </Button>
          <span className="code code-U">!</span>
        </div>
      ))
    },
    {
      id: 'staged',
      title: 'Staged Changes',
      count: staged.length,
      content: <Files files={staged} staged action="Unstage" run={(paths) => attempt('Unstage', () => window.meicode.git.unstage(paths))} />
    },
    {
      id: 'changes',
      title: 'Changes',
      count: changed.length,
      content: <Files files={changed} staged={false} action="Stage" run={(paths) => attempt('Stage', () => window.meicode.git.stage(paths))} />
    }
  ].filter((s) => s.count > 0 || s.id === 'changes')

  return (
    <div className="column">
      <div className="commit-box">
        {needsPublish && (
          <Button size="sm" disabled={!!busy} onClick={() => void publish()}>
            Publish Branch
          </Button>
        )}
        <MultiLineTextField
          label="Commit message"
          hideLabel
          placeholder="Message (Ctrl+Enter to commit)"
          minRows={2}
          value={message}
          onValueChange={setMessage}
          onKeyDown={(e) => e.ctrlKey && e.key === 'Enter' && void commit()}
        />
        <Button size="sm" disabled={!canCommit} onClick={() => void commit()}>
          {busy ? `${busy}…` : 'Commit'}
        </Button>
        {['Pull', 'Push', 'Publish', 'Commit', 'Finish'].includes(busy ?? '') && (
          <Button variant="outline" size="sm" onClick={cancel}>
            Cancel {busy}
          </Button>
        )}
      </div>
      <Scrollbar variant="gooey" autoHide label="Source control files" className="fill">
        <List variant="gooey" className="px-2 pb-2" defaultValue={['conflicts', 'staged', 'changes']} sections={sections} />
      </Scrollbar>
    </div>
  )
}

async function resolve(path: string): Promise<void> {
  const answer = await window.meicode.workspace.ask(
    `Mark ${path} as resolved? Its current content on disk will be staged, conflict markers included.`,
    ['Mark Resolved', 'Cancel']
  )
  if (answer === 0) await attempt('Mark resolved', () => window.meicode.git.stage([path]))
}

function Files(props: {
  files: GitFileStatus[]
  staged: boolean
  action: 'Stage' | 'Unstage'
  run: (paths: string[]) => Promise<void>
}) {
  const { files, staged, action, run } = props
  const sign = <Icon name={action === 'Stage' ? 'add' : 'remove'} />
  // Both sides of a rename move together.
  const pathsOf = (f: GitFileStatus) => (f.origPath && staged ? [f.path, f.origPath] : [f.path])
  if (files.length === 0) return <p className="text-muted-foreground">Nothing has changed.</p>
  return (
    <>
      {files.map((f) => {
        const code = staged ? f.index : f.worktree
        return (
          <div key={f.path} className="scm-row">
            <button className="scm-file" title={f.path} onClick={() => open({ kind: 'diff', path: f.path, staged })}>
              {f.path}
            </button>
            <Button variant="ghost" size="sm" className="size-7 px-0" title={action} aria-label={`${action} ${f.path}`} onClick={() => void run(pathsOf(f))}>
              {sign}
            </Button>
            <span className={`code code-${code}`}>{code === '?' ? 'U' : code}</span>
          </div>
        )
      })}
      <Button variant="outline" size="sm" className="mt-2" aria-label={`${action} all`} onClick={() => void run(files.flatMap(pathsOf))}>
        {sign} {action} All
      </Button>
    </>
  )
}
