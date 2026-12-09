import { useEffect, useState } from 'react'
import { errorText } from '../errors'
import { children } from './session'
import type { Variable } from './state'

const PAGE = 100

/** A value; what has parts opens on a click. */
export function Value({ variable, open: startOpen = false }: { variable: Variable; open?: boolean }) {
  const { name, value, ref, indexed } = variable
  const [parts, setParts] = useState<Variable[]>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState(startOpen && ref > 0)

  const load = (start?: number) =>
    children(ref, start).then(
      (found) => setParts((now) => (start ? [...(now ?? []), ...found] : found)),
      (e) => setError(errorText(e))
    )
  useEffect(() => {
    if (open && !parts) void load(indexed ? 0 : undefined)
  }, [open])
  return (
    <div className="debug-value">
      <button className="debug-row" disabled={!ref} aria-expanded={ref ? open : undefined} onClick={() => setOpen(!open)} title={value}>
        <span className="debug-twist">{ref ? (open ? '▾' : '▸') : ''}</span>
        {name && <span className="debug-name">{name}:</span>} <span>{value}</span>
      </button>
      {open && (
        <div className="debug-parts">
          {error && <p className="agent-error">{error}</p>}
          {parts?.map((p, i) => <Value key={`${p.name}:${i}`} variable={p} />)}
          {indexed && parts && parts.length < indexed && (
            <button className="link" onClick={() => void load(parts.length)}>
              Show {Math.min(PAGE, indexed - parts.length)} more
            </button>
          )}
        </div>
      )}
    </div>
  )
}
