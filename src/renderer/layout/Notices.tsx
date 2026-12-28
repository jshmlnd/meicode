import { Info, Sparkles } from 'lucide-react'
import { NotificationCenter } from '@/components/notification-center'
import { useNotices } from '../ui/toast'

const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { timeStyle: 'short' })
const change = useNotices.setState

/** What happened, also after its toast has left. */
export function Notices() {
  const list = useNotices((s) => s.list)
  return (
    <NotificationCenter
      size="sm"
      className="size-8"
      notifications={list.map(({ id, title, text, at, read, open }) => ({
        id, title, text, read, when: time(at), icon: open ? <Sparkles /> : <Info />
      }))}
      onRead={(ids) => change((s) => ({ list: s.list.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)) }))}
      onDismiss={(id) => change((s) => ({ list: s.list.filter((n) => n.id !== id) }))}
      onSelect={({ id }) => list.find((n) => n.id === id)?.open?.()}
    />
  )
}
