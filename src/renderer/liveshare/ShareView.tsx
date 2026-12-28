import type { ReactNode } from 'react'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/button'
import { EmptyState } from '@/components/empty-state'
import { Scrollbar } from '@/components/scrollbar'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { askForCode, follow, leave, startSharing } from './share'
import { useShare } from './state'

function People() {
  const who = useShare((s) => s.who)
  const following = useShare((s) => s.following)
  return (
    <ul className="px-3 pb-3" aria-label="People">
      {who.map((w) => (
        <li key={w.clientId} className={`flex h-10 items-center gap-2.5 ls-c${w.color}`}>
          {/* The ring has the color of their cursor. */}
          <span aria-hidden className="flex">
            <Avatar name={w.name} className="size-6 text-[10px] ring-2 ring-(--c)" />
          </span>
          <span className="min-w-0 flex-1 truncate">
            {w.name}
            {w.self && ' (you)'}
          </span>
          {!w.self && (
            <Button
              variant={following === w.clientId ? 'primary' : 'outline'}
              size="sm"
              aria-pressed={following === w.clientId}
              onClick={() => follow(following === w.clientId ? null : w.clientId)}
            >
              Follow
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

function Card({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="share" />} title={title} description={description}>
      {children}
    </EmptyState>
  )
}

export function ShareView() {
  const s = useShare()
  const hasFolder = useStore((st) => !!st.root)
  const live = !s.busy && !s.ended && !s.error
  return (
    <Scrollbar autoHide label="LiveShare" className="fill">
      {s.error && (
        <p className="agent-error px-3" role="alert">
          {s.error}
        </p>
      )}
      {s.role === 'guest' ? (
        <>
          {!s.error && (
            <p className="px-3 pb-2 text-muted-foreground" role="status">
              {s.busy ? 'Joining…' : (s.ended ?? `Editing ${s.folder} with ${s.hostName}.`)}
            </p>
          )}
          {live && (
            <>
              <People />
              <div className="px-3">
                <Button variant="outline" size="sm" className="w-full" onClick={() => void leave()}>
                  Leave
                </Button>
              </div>
            </>
          )}
        </>
      ) : s.role === 'host' ? (
        <>
          <Card
            title="Give this code to the others"
            description={
              <>
                <output aria-label="Session code" className="my-1 block font-mono text-2xl tracking-widest text-foreground select-text">
                  {s.code}
                </output>
                It stops working when you stop sharing.
              </>
            }
          >
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(s.code!).catch(() => {})}>
              Copy Code
            </Button>
            <Button variant="outline" size="sm" onClick={() => void leave()}>
              Stop Sharing
            </Button>
          </Card>
          <People />
        </>
      ) : (
        <Card title="Edit together" description="Edit the same folder at the same time. You approve each person who joins.">
          <Button size="sm" disabled={!hasFolder || s.busy} onClick={() => void startSharing()}>
            Share This Folder
          </Button>
          <Button variant="outline" size="sm" onClick={askForCode}>
            Join a Session…
          </Button>
        </Card>
      )}
    </Scrollbar>
  )
}
