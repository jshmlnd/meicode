import { useEffect, useState } from 'react'
import { AlertDialog } from 'zjkm-ui/alert-dialog'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import type { Version } from '../../shared/api'
import { baseName } from '../editor/actions'
import { activeTab } from '../editor/tabs'
import { errorText } from '../errors'
import { useStore } from '../store'
import { LABELS, openVersion, restoreVersion, when } from './history'

const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`)

/** The versions of the active file. */
export function HistoryList() {
  const path = useStore((s) => {
    const tab = activeTab(s.editor)
    return tab && 'path' in tab ? tab.path : null
  })
  const visible = useStore((s) => s.rightOpen && s.rightTab === 'history')
  const [shown, setShown] = useState<{ path: string; versions: Version[]; tooLarge: boolean } | { path: string; error: string }>()
  const [restoring, setRestoring] = useState<Version>()
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (!visible || !path) return
    let latest = 0
    let gone = false
    const load = async () => {
      const id = ++latest
      const next = await window.meicode.history.list(path).then(
        (list) => ({ path, ...list }),
        (e: unknown) => ({ path, error: errorText(e) })
      )
      if (!gone && id === latest) setShown(next)
    }
    void load()
    const stop = window.meicode.history.onChange(() => void load())
    return () => {
      gone = true
      stop()
    }
  }, [path, visible])

  if (!path) return <p className="empty">Open a file to see its history.</p>
  if (shown?.path !== path) return null
  if ('error' in shown) return <p className="empty">{shown.error}</p>
  const { versions, tooLarge } = shown
  return (
    <>
      {tooLarge && <p className="empty">This file is larger than 10 MB, so no versions of it are kept.</p>}
      {!tooLarge && versions.length === 0 && <p className="empty">{baseName(path)} has no history yet. Every save adds to it.</p>}
      {versions.length > 0 && (
        <>
          <div className="view-actions">
            <strong title={path}>{baseName(path)}</strong>
            <button className="push" onClick={() => setDeleting(true)}>
              Delete History
            </button>
          </div>
          <ThinScrollbar label="History" className="fill">
            <ul className="history" aria-label={`History of ${baseName(path)}`}>
              {versions.map((v) => (
                <li key={v.id} className="scm-row">
                  <button className="scm-file" title={new Date(v.time).toLocaleString()} onClick={() => openVersion(path, v)}>
                    {when(v.time)} <small>{LABELS[v.source]} · {size(v.size)}</small>
                  </button>
                  <button aria-label={`Restore ${when(v.time)}`} onClick={() => setRestoring(v)}>
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </ThinScrollbar>
        </>
      )}
      <AlertDialog
        open={restoring !== undefined}
        title={`Restore ${baseName(path)} to ${restoring ? when(restoring.time) : ''}?`}
        description="It is kept as it is now first, so you can go back."
        confirmLabel="Restore"
        onConfirm={() => {
          const { id } = restoring!
          setRestoring(undefined)
          void restoreVersion(path, id)
        }}
        onCancel={() => setRestoring(undefined)}
      />
      <AlertDialog
        open={deleting}
        title={`Delete the history of ${baseName(path)}?`}
        description="The file itself stays. This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          setDeleting(false)
          window.meicode.history.forget(path).catch((e) => toast('Could not delete the history', { description: errorText(e) }))
        }}
        onCancel={() => setDeleting(false)}
      />
    </>
  )
}
