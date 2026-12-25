import { useEffect, useRef, useState } from 'react'
import { Scrollbar } from '@/components/scrollbar'
import { TextInput } from '@/components/text-input'
import { evaluate, useDebug } from '../debug/state'

const COLORS = { out: '', error: 'text-destructive', asked: 'text-muted-foreground' }

export function DebugConsoleView() {
  const log = useDebug((s) => s.log)
  const paused = useDebug((s) => s.status === 'paused')
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [log])
  return (
    <div className="column">
      <Scrollbar variant="gooey" autoHide label="Debug Console" className="fill">
        <pre className="log">{log.map((entry) => <span key={entry.id} className={COLORS[entry.kind]}>{entry.text}</span>)}</pre>
        <div ref={end} />
      </Scrollbar>
      <div className="px-3 pb-2">
        <TextInput
          label="Evaluate"
          hideLabel
          placeholder={paused ? 'Evaluate (Enter)' : 'Evaluates while the program is paused'}
          disabled={!paused}
          value={text}
          onValueChange={setText}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !text.trim()) return
            void evaluate(text.trim())
            setText('')
          }}
        />
      </div>
    </div>
  )
}
