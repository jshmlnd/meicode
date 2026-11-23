import { useEffect, useState } from 'react'
import { toast } from 'zjkm-ui/toaster'

export function Welcome() {
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => void window.meicode.workspace.recent().then(setRecent), [])
  return (
    <div className="welcome">
      <button className="primary" onClick={() => void window.meicode.workspace.openFolder()}>
        Open Folder
      </button>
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
