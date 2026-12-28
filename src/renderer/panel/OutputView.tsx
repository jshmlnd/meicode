import { useEffect, useRef, useState } from 'react'
import { Dropdown } from '@/components/dropdown'
import { EmptyState } from '@/components/empty-state'
import { Scrollbar } from '@/components/scrollbar'
import { useStore } from '../store'

export function OutputView() {
  const output = useStore((s) => s.output)
  const channels = Object.keys(output)
  const [picked, setPicked] = useState<string>()
  const channel = picked ?? channels[0]
  const lines = channel ? output[channel] : undefined
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [lines])

  if (!channel) return <EmptyState variant="stack" size="sm" color="var(--bg-active)" title="Nothing has been written here yet." className="py-4" />
  return (
    <div className="column">
      <Dropdown label="Output channel" options={channels.map((c) => ({ value: c, label: c }))} value={channel} onValueChange={setPicked} className="mx-3 h-8 self-start" />
      <Scrollbar autoHide label="Output" className="fill">
        <pre className="log">{lines?.join('\n')}</pre>
        <div ref={end} />
      </Scrollbar>
    </div>
  )
}
