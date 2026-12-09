import { useEffect, useRef, useState } from 'react'
import { clearConsole, evaluate } from '../debug/session'
import { useDebug } from '../debug/state'
import { Value } from '../debug/Variables'

const history: string[] = []

export function DebugConsoleView() {
  const lines = useDebug((s) => s.console)
  const running = useDebug((s) => s.status !== 'off')
  const [typed, setTyped] = useState('')
  const [back, setBack] = useState(0)
  const end = useRef<HTMLDivElement>(null)
  // Braces: what scrollIntoView returns is no cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [lines])
  return (
    <div className="column debug-console">
      <div className="log debug-log" aria-label="Debug Console" role="log">
        {lines.map((l, i) =>
          l.ref && running ? (
            <Value key={i} variable={{ name: '', value: l.text, ref: l.ref }} />
          ) : (
            <span key={i} className={`debug-${l.kind}`}>
              {l.kind === 'in' ? `> ${l.text}\n` : l.text.endsWith('\n') ? l.text : `${l.text}\n`}
            </span>
          )
        )}
        <div ref={end} />
      </div>
      <form
        className="debug-input"
        onSubmit={(e) => {
          e.preventDefault()
          if (!typed.trim()) return
          history.push(typed)
          setTyped('')
          setBack(0)
          void evaluate(typed)
        }}
      >
        <input
          aria-label="Evaluate"
          placeholder={running ? 'Evaluate an expression' : 'Start debugging to evaluate'}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
            e.preventDefault()
            const next = Math.max(0, Math.min(history.length, back + (e.key === 'ArrowUp' ? 1 : -1)))
            setBack(next)
            setTyped(next ? history[history.length - next]! : '')
          }}
        />
        <button type="button" onClick={clearConsole}>
          Clear
        </button>
      </form>
    </div>
  )
}
