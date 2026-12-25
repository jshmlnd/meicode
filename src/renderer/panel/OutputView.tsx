import { useEffect, useRef, useState } from 'react'
import { Dropdown } from '@/components/dropdown'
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

  if (!channel) return <p className="empty">Nothing has been written here yet.</p>
  return (
    <div className="column">
      <Dropdown variant="gooey" label="Output channel" options={channels.map((c) => ({ value: c, label: c }))} value={channel} onValueChange={setPicked} className="mx-3 h-8 self-start" />
      <Scrollbar variant="gooey" autoHide label="Output" className="fill">
        <pre className="log">{lines?.join('\n')}</pre>
        <div ref={end} />
      </Scrollbar>
    </div>
  )
}
