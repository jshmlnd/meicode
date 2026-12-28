import { Button } from '@/components/button'
import { ContextMenu } from '@/components/context-menu'
import { EmptyState } from '@/components/empty-state'
import { folderMenu, openRecent, useRecent } from '../explorer/recent'
import { cancelClone, pickClone } from '../github/clone'
import { useGitHub } from '../github/github'
import { Icon } from '../ui/Icon'
import { startTour } from './Tour'

export function Welcome() {
  const recent = useRecent((s) => s.list)
  const cloning = useGitHub((s) => s.cloning)
  return (
    <div className="welcome">
      <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="files" />} title="No folder is open" description="Files, search, git and the AI work in a folder." className="px-0 pt-4 pb-6" />
      <Button onClick={() => void window.meicode.workspace.openFolder()}>Open Folder</Button>
      <Button variant="outline" className="mt-1" onClick={() => (cloning ? cancelClone() : void pickClone())}>
        {cloning ? 'Cancel Clone' : 'Clone Repository…'}
      </Button>
      <Button variant="ghost" className="mt-1" onClick={startTour}>
        Take the Tour
      </Button>
      {recent.length > 0 && <h3>Recent</h3>}
      {recent.map((folder) => (
        <ContextMenu key={folder} items={folderMenu(folder)}>
          <Button variant="ghost" size="sm" className="w-full justify-start" title={folder} onClick={() => openRecent(folder)}>
            <span className="truncate">{folder}</span>
          </Button>
        </ContextMenu>
      ))}
    </div>
  )
}
