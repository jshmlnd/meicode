import { useEffect, useRef, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { useStore } from '../store'

export function OutputView() {
  const output = useStore((s) => s.output)
  const channels = Object.keys(output)
  const [picked, setPicked] = useState<string>()
  const channel = picked ?? channels[0]
  const lines = channel ? output[channel] : undefined
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => end.current?.scrollIntoView({ block: 'nearest' }), [lines])

  return (
    <div className="column">
      <select aria-label="Output channel" value={channel} onChange={(e) => setPicked(e.target.value)}>
        {channels.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <ThinScrollbar label="Output" className="fill">
        <pre className="log">{lines?.join('\n')}</pre>
        <div ref={end} />
      </ThinScrollbar>
    </div>
  )
}
