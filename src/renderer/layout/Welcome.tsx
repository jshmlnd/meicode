import { useEffect, useState } from 'react'
import { toast } from 'zjkm-ui/toaster'
import { cancelClone, pickClone } from '../github/clone'
import { useGitHub } from '../github/github'

export function Welcome() {
  const [recent, setRecent] = useState<string[]>([])
  const cloning = useGitHub((s) => s.cloning)
  useEffect(() => void window.meicode.workspace.recent().then(setRecent), [])
  return (
    <div className="welcome">
      <button className="primary" onClick={() => void window.meicode.workspace.openFolder()}>
        Open Folder
      </button>
      {cloning ? (
        <button onClick={cancelClone}>Cancel Clone</button>
      ) : (
        <button onClick={() => void pickClone()}>Clone Repository…</button>
      )}
      {recent.length > 0 && <h3>Recent</h3>}
      {recent.map((folder) => (
        <button
          key={folder}
          className="link"
          onClick={() =>
            window.meicode.workspace.open(folder).catch(() => toast('Could not open folder', { description: folder }))
          }
        >
          {folder}
        </button>
      ))}
    </div>
  )
}
