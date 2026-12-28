import { useEffect, useState } from 'react'
import { VersionHistory } from '@/components/version-history'
import type { Change } from '../../shared/api'
import { errorText } from '../errors'
import { FileList } from './Changes'
import { restore } from './restore'

const when = (time: number) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })

/** The checkpoints of this folder. Each was saved before a run or a restore. */
export function History() {
  const [checkpoints, setCheckpoints] = useState<{ id: string; time: number }[]>()
  const [error, setError] = useState<string>()
  const load = () => window.meicode.agent.checkpoints().then(setCheckpoints, (e: unknown) => setError(errorText(e)))
  useEffect(() => void load(), [])
  if (error) return <p className="empty">Could not list the checkpoints. {error}</p>
  if (!checkpoints) return null
  if (checkpoints.length === 0) return <p className="empty">No checkpoints yet. One is saved every time the AI starts to work, and stays here to go back to.</p>
  return (
    <VersionHistory
      size="sm"
      label="Checkpoints"
      className="h-full rounded-none border-0 bg-transparent"
      restoreLabel="Restore"
      versions={[
        { id: 'now', title: 'Now', when: 'as the files are', content: <p>Pick a checkpoint to see what changed since then.</p> },
        ...checkpoints.map(({ id, time }) => ({ id, title: 'Checkpoint', when: when(time), content: <Since checkpoint={id} /> }))
      ]}
      // Says itself whether it worked, or was called off.
      onRestore={async (id) => {
        const done = await restore(id)
        await load()
        return done
      }}
    />
  )
}

function Since({ checkpoint }: { checkpoint: string }) {
  const [files, setFiles] = useState<Change[] | string>()
  useEffect(() => {
    let stale = false
    window.meicode.agent.changes(checkpoint).then(
      (list) => !stale && setFiles(list),
      (e: unknown) => !stale && setFiles(errorText(e))
    )
    return () => void (stale = true)
  }, [checkpoint])
  if (!files) return null
  if (typeof files === 'string') return <p>{files}</p>
  if (files.length === 0) return <p>Nothing is different from now.</p>
  return (
    <>
      <p className="mb-2">{files.length === 1 ? '1 file is' : `${files.length} files are`} different now.</p>
      <FileList checkpoint={checkpoint} files={files} />
    </>
  )
}
