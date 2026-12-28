import { useEffect, useRef, useState } from 'react'
import { ActivityTimeline } from '@/components/activity-timeline'
import type { Commit } from '../../shared/api'
import { errorText } from '../errors'
import { useStore } from '../store'

const PAGE = 50
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' })
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

/** The commits of the branch, the newest first. */
export function HistoryView() {
  const head = useStore((s) => s.git?.head)
  const box = useRef<HTMLDivElement>(null)
  const [commits, setCommits] = useState<Commit[]>()
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string>()

  /** From the start again, so a commit made meanwhile shifts nothing. */
  const load = async (count: number, wanted = () => true) => {
    try {
      const list = await window.meicode.git.log(count + 1)
      if (!wanted()) return
      setCommits(list.slice(0, count))
      setMore(list.length > count)
      setError(undefined)
    } catch (e) {
      if (wanted()) setError(errorText(e))
    }
  }
  const shown = useRef(PAGE)
  useEffect(() => {
    let stale = false
    void load(shown.current, () => !stale)
    return () => void (stale = true)
  }, [head])

  if (error) return <p className="empty">Could not read the history. {error}</p>
  if (!commits) return null
  if (commits.length === 0) return <p className="empty">There are no commits yet.</p>
  return (
    <div ref={box} className="history" tabIndex={0} role="region" aria-label="Commit history">
      <ActivityTimeline
        size="sm"
        label="Commits"
        scroller={box}
        items={commits.map((c) => {
          const at = new Date(c.time * 1000)
          return {
            id: c.sha, who: c.author, what: c.subject, when: clock.format(at), dateTime: at.toISOString(), group: day.format(at),
            detail: (
              <>
                <code>{c.sha}</code>
                {c.body && <p className="mt-2 whitespace-pre-wrap">{c.body}</p>}
              </>
            )
          }
        })}
        onMore={more ? () => load((shown.current += PAGE)) : undefined}
      />
    </div>
  )
}
