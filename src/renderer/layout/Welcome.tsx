import { useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { toast } from '../ui/toast'

export const openRecent = (folder: string): void =>
  void window.meicode.workspace.open(folder).catch(() => toast('Could not open folder', { description: folder }))

export function Welcome() {
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => void window.meicode.workspace.recent().then(setRecent), [])
  return (
    <div className="welcome">
      <Button onClick={() => void window.meicode.workspace.openFolder()}>Open Folder</Button>
      {recent.length > 0 && <h3>Recent</h3>}
      {recent.map((folder) => (
        <Button key={folder} variant="ghost" size="sm" className="justify-start" title={folder} onClick={() => openRecent(folder)}>
          <span className="truncate">{folder}</span>
        </Button>
      ))}
    </div>
  )
}
