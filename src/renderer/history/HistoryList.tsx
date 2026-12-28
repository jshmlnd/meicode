import { useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DiffViewer } from '@/components/diff-viewer'
import { VersionHistory } from '@/components/version-history'
import type { Version } from '../../shared/api'
import { baseName } from '../editor/actions'
import { activeTab } from '../editor/tabs'
import { errorText } from '../errors'
import { useStore } from '../store'
import { toast } from '../ui/toast'
import { LABELS, openVersion, restoreVersion, when } from './history'

/** Longer files are compared in the editor, which does it beside the window. */
const PREVIEW = 100_000
const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`)

/** The versions of the active file. */
export function HistoryList() {
  const path = useStore((s) => {
    const tab = activeTab(s.editor)
    return tab && 'path' in tab ? tab.path : null
  })
  const visible = useStore((s) => s.rightOpen && s.rightTab === 'history')
  const [shown, setShown] = useState<{ path: string; versions: Version[]; tooLarge: boolean } | { path: string; error: string }>()
  const [restoring, setRestoring] = useState<{ version: Version; done: (ok: boolean | Promise<boolean>) => void }>()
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
  const name = baseName(path)
  return (
    <>
      {tooLarge && <p className="empty">This file is larger than 10 MB, so no versions of it are kept.</p>}
      {!tooLarge && versions.length === 0 && <p className="empty">{name} has no history yet. Every save adds to it.</p>}
      {versions.length > 0 && (
        <VersionHistory
          // Another file starts at its present state.
          key={path}
          size="sm"
          label={`History of ${name}`}
          className="h-full rounded-none border-0 bg-transparent"
          restoreLabel="Restore"
          versions={[
            {
              id: 'now', title: 'Now', when: name,
              content: (
                <>
                  <p className="mb-3">Pick a version to see how it differs from now.</p>
                  <Button variant="outline" size="sm" onClick={() => setDeleting(true)}>
                    Delete History
                  </Button>
                </>
              )
            },
            ...versions.map((v) => ({
              id: String(v.id), title: LABELS[v.source], when: when(v.time), change: size(v.size), content: <Difference path={path} version={v} newest={versions[0]!} />
            }))
          ]}
          onRestore={(id) => new Promise<boolean>((done) => setRestoring({ version: versions.find((v) => String(v.id) === id)!, done }))}
        />
      )}
      <ConfirmDialog
        open={restoring !== undefined}
        title={`Restore ${name} to ${restoring ? when(restoring.version.time) : ''}?`}
        description="It is kept as it is now first, so you can go back."
        confirmLabel="Restore"
        onConfirm={() => restoring!.done(restoreVersion(path, restoring!.version.id))}
        onOpenChange={() => {
          // Too late to say no once it was confirmed.
          restoring?.done(false)
          setRestoring(undefined)
        }}
      />
      <ConfirmDialog
        open={deleting}
        title={`Delete the history of ${name}?`}
        description="The file itself stays. This cannot be undone."
        confirmLabel="Delete"
        danger
        onConfirm={() => void window.meicode.history.forget(path).catch((e) => toast('Could not delete the history', { description: errorText(e) }))}
        onOpenChange={() => setDeleting(false)}
      />
    </>
  )
}

/** What is different now. `newest`: looks again when there is another one. */
function Difference({ path, version, newest }: { path: string; version: Version; newest: Version }) {
  const [texts, setTexts] = useState<[string, string] | string>()
  useEffect(() => {
    let stale = false
    const { fs, history } = window.meicode
    Promise.all([history.content(path, version.id), fs.read(path).catch(() => null)]).then(
      ([then, now]) => {
        if (stale) return
        if (then.kind !== 'text' || (now && now.kind !== 'text')) setTexts('This file is not text, so its changes cannot be shown.')
        else if (then.text.length + (now?.text.length ?? 0) > PREVIEW) setTexts('It is too long to compare here.')
        else setTexts([then.text, now?.text ?? ''])
      },
      (e: unknown) => !stale && setTexts(errorText(e))
    )
    return () => void (stale = true)
  }, [path, version.id, newest.id, newest.time])
  if (!texts) return null
  return (
    <>
      {typeof texts === 'string' ? <p>{texts}</p>
        : texts[0] === texts[1] ? <p>The file is the same now.</p>
        : <DiffViewer className="rounded-xl" size="sm" defaultView="inline" title={baseName(path)} before={texts[0]} after={texts[1]} />}
      <Button variant="outline" size="sm" className="mt-3" onClick={() => openVersion(path, version)}>
        Open in Editor
      </Button>
    </>
  )
}
