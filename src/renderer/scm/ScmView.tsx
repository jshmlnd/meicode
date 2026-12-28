import { useMemo, useState } from 'react'
import { History, ScanSearch } from 'lucide-react'
import { Button } from '@/components/button'
import { EmptyState } from '@/components/empty-state'
import { type SourceChange, SourceControl } from '@/components/source-control'
import { Tooltip } from '@/components/tooltip'
import type { GitFileStatus, StatusCode } from '../../shared/api'
import { baseName, open } from '../editor/actions'
import { fileIcon, iconUrl } from '../explorer/icons'
import { useExtensions } from '../extensions/state'
import { ReviewList } from '../review/ReviewList'
import { pickReview } from '../review/state'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { attempt, cancel, isChanged, isConflict, isStaged, pickBranch, publish, report } from './git'

const STATUS: Partial<Record<StatusCode, SourceChange['status']>> = { A: 'added', C: 'added', D: 'deleted', R: 'renamed', '?': 'untracked' }
const CANCELLABLE = ['Pull', 'Push', 'Publish', 'Commit', 'Finish', 'Open Pull Request']

function toChanges(files: GitFileStatus[]): SourceChange[] {
  const change = ({ path }: GitFileStatus, status: SourceChange['status'], staged = false): SourceChange => ({
    path, status, staged, icon: <img src={iconUrl(fileIcon(baseName(path)))} alt="" draggable={false} className="size-4 shrink-0" />
  })
  return [
    ...files.filter(isConflict).map((f) => change(f, 'conflict')),
    ...files.filter(isStaged).map((f) => change(f, STATUS[f.index] ?? 'modified', true)),
    ...files.filter(isChanged).map((f) => change(f, STATUS[f.worktree] ?? 'modified'))
  ]
}

export function ScmView() {
  const git = useStore((s) => s.git)
  const error = useStore((s) => s.gitError)
  const busy = useStore((s) => s.gitBusy)
  const needsPublish = useStore((s) => s.needsPublish)
  const icons = useExtensions((s) => s.icons)
  const [message, setMessage] = useState('')
  const changes = useMemo(() => toChanges(git?.files ?? []), [git, icons])
  if (error) return <p className="empty">{error}</p>
  if (!git) return <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="branch" />} title="This folder is not a git repository." />

  const stage = (paths: string[], staged: boolean) => {
    const { git: api } = window.meicode
    if (staged) return attempt('Stage', () => api.stage(paths))
    // Both sides of a rename move together.
    const olds = git.files.filter((f) => f.origPath && paths.includes(f.path)).map((f) => f.origPath!)
    return attempt('Unstage', () => api.unstage([...paths, ...olds]))
  }
  const commit = async (text: string) => {
    const ok = await report('Commit', () => window.meicode.git.commit(text))
    // Steps can take a while; the next message may already be there.
    if (ok) setMessage((now) => (now === text ? '' : now))
    return ok
  }

  return (
    <div className="column">
      <SourceControl
        size="sm"
        className="min-h-0 flex-1 rounded-none border-0 bg-transparent"
        changes={changes}
        onStage={(paths, staged) => void stage(paths, staged)}
        message={message}
        onMessageChange={setMessage}
        onCommit={commit}
        busy={busy}
        onCancel={CANCELLABLE.includes(busy ?? '') ? cancel : undefined}
        onResolve={(path) => void resolve(path)}
        onSelect={({ path, status, staged }) => open(status === 'conflict' ? { kind: 'file', path } : { kind: 'diff', path, staged: !!staged })}
        branch={git.branch ?? 'detached'}
        onBranch={() => void pickBranch()}
        actions={
          <>
            <Tooltip label="Review with AI">
              <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Review…" onClick={() => void pickReview()}>
                <ScanSearch />
              </Button>
            </Tooltip>
            <Tooltip label="Commit history">
              <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Commit history" onClick={() => open({ kind: 'history' })}>
                <History />
              </Button>
            </Tooltip>
          </>
        }
      >
        {needsPublish && (
          <Button size="sm" className="w-full" disabled={!!busy} onClick={() => void publish()}>
            Publish Branch
          </Button>
        )}
      </SourceControl>
      <ReviewList />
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
