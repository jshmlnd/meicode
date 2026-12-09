import { type ReactNode, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { defaultLaunch } from '../../shared/launch'
import { open, openText } from '../editor/actions'
import { activeTab } from '../editor/tabs'
import { useStore } from '../store'
import { NameInput } from '../ui/NameInput'
import { start, useConfigs } from './actions'
import { change, remove, removeAll, useBreakpoints } from './breakpoints'
import { focusFrame, pause, resume, setWatches, step, stopDebug } from './session'
import { useDebug } from './state'
import { Value } from './Variables'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="debug-section">
      <summary>{title}</summary>
      <div role="group" aria-label={title}>
        {children}
      </div>
    </details>
  )
}

function Controls() {
  const { status } = useDebug()
  const { launches, selected } = useConfigs()
  const file = useStore((s) => {
    const tab = activeTab(s.editor)
    return tab && tab.kind === 'file' ? tab.path : null
  })
  if (status === 'off') {
    const fallback = file ? defaultLaunch(file) : null
    return (
      <div className="debug-start">
        {launches.length > 0 ? (
          <select aria-label="Configuration" value={selected ?? ''} onChange={(e) => useConfigs.setState({ selected: e.target.value })}>
            {launches.map((l, i) => (
              <option key={i}>{l.name}</option>
            ))}
          </select>
        ) : (
          <span>{fallback?.name ?? 'Open a JavaScript, TypeScript or Python file'}</span>
        )}
        <button className="primary" disabled={launches.length === 0 && !fallback} title="F5" onClick={() => void start()}>
          Start
        </button>
      </div>
    )
  }
  const stopped = status === 'stopped'
  const buttons = [
    ['Continue', 'F5', resume, stopped],
    ['Pause', 'F6', pause, status === 'running'],
    ['Step Over', 'F10', () => step('over'), stopped],
    ['Step Into', 'F11', () => step('in'), stopped],
    ['Step Out', 'Shift+F11', () => step('out'), stopped],
    ['Restart', 'Ctrl+Shift+F5', () => void start(true), status !== 'starting'],
    ['Stop', 'Shift+F5', () => void stopDebug(), true]
  ] as const
  return (
    <div className="debug-toolbar" role="toolbar" aria-label="Debugger">
      {buttons.map(([label, key, run, can]) => (
        <button key={label} disabled={!can} title={key} onClick={run}>
          {label}
        </button>
      ))}
    </div>
  )
}

function Watch() {
  const watches = useDebug((s) => s.watches)
  const [typed, setTyped] = useState('')
  const [editing, setEditing] = useState<string>()
  const names = watches.map((w) => w.expression)
  const rename = (from: string, to: string) => {
    setEditing(undefined)
    if (to && !names.includes(to)) setWatches(names.map((n) => (n === from ? to : n)))
  }
  return (
    <Section title="Watch">
      {watches.map((w) => (
        <div key={w.expression} className="debug-line">
          {editing === w.expression ? (
            <NameInput initial={w.expression} wholeName onDone={(to) => rename(w.expression, to)} />
          ) : (
            <div
              className={w.error ? 'agent-error' : undefined}
              onDoubleClick={() => setEditing(w.expression)}
              onKeyDown={(e) => e.key === 'F2' && setEditing(w.expression)}
            >
              <Value key={`${w.ref}`} variable={{ name: w.expression, value: w.value, ref: w.ref }} />
            </div>
          )}
          <button aria-label={`Edit ${w.expression}`} title="Edit (F2)" onClick={() => setEditing(w.expression)}>
            ✎
          </button>
          <button aria-label={`Remove ${w.expression}`} title="Remove" onClick={() => setWatches(names.filter((n) => n !== w.expression))}>
            ×
          </button>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (typed.trim() && !names.includes(typed.trim())) setWatches([...names, typed.trim()])
          setTyped('')
        }}
      >
        <input aria-label="Add a watch" placeholder="Add an expression (Enter)" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </form>
    </Section>
  )
}

function Breakpoints() {
  const { list, exceptions } = useBreakpoints()
  const filters = useDebug((s) => s.filters)
  return (
    <Section title="Breakpoints">
      {filters.map((f) => (
        <label key={f.filter} className="debug-check">
          <input
            type="checkbox"
            checked={exceptions[f.filter] ?? f.default}
            onChange={(e) => useBreakpoints.setState({ exceptions: { ...exceptions, [f.filter]: e.target.checked } })}
          />
          {f.label}
        </label>
      ))}
      {list.map((b) => (
        <div key={`${b.path}:${b.line}`} className="debug-line">
          <label className="debug-check">
            <input type="checkbox" aria-label={`${b.path} line ${b.line}`} checked={b.enabled} onChange={(e) => change(b, { enabled: e.target.checked, verified: undefined })} />
          </label>
          <button className="debug-row" title={b.message} onClick={() => openText({ kind: 'file', path: b.path }, { line: b.line, column: 1 })}>
            {b.path}:{b.line}
            {b.verified === false && <small> not set</small>}
          </button>
          <button aria-label={`Remove breakpoint ${b.path} line ${b.line}`} title="Remove" onClick={() => remove(b)}>
            ×
          </button>
        </div>
      ))}
      {list.length > 0 && (
        <button className="link" onClick={removeAll}>
          Remove All
        </button>
      )}
    </Section>
  )
}

export function RunView() {
  const { status, sessions, focus, frames, scopes, error } = useDebug()
  const problems = useConfigs((s) => s.problems)
  return (
    <div className="column">
      <Controls />
      {error && (
        <div className="debug-note">
          <p className="agent-error" role="alert">
            {error}
          </p>
          {error.includes('debug.jsDebugPath') && (
            <button className="link" onClick={() => open({ kind: 'settings' })}>
              Open Settings
            </button>
          )}
        </div>
      )}
      {status === 'off' && problems.map((p) => <p key={p} className="debug-note">{p}</p>)}
      <ThinScrollbar label="Debugger" className="fill">
        {status !== 'off' && (
          <>
            <Section title="Call Stack">
              {sessions.flatMap((s) =>
                s.threads.map((t) => {
                  const here = focus?.session === s.id && focus.thread === t.id
                  return (
                    <div key={`${s.id}:${t.id}`}>
                      <button className="debug-row" aria-current={here} onClick={() => void focusFrame(s.id, t.id)} disabled={!t.stopped}>
                        {sessions.length > 1 && `${s.name} · `}
                        {t.name} <small>{t.stopped ? 'paused' : 'running'}</small>
                      </button>
                      {here &&
                        frames.map((f) => (
                          <button
                            key={f.id}
                            className={`debug-row debug-frame${f.subtle || !f.path ? ' subtle' : ''}`}
                            aria-current={focus.frame === f.id}
                            onClick={() => void focusFrame(s.id, t.id, f.id)}
                          >
                            {f.name} <small>{f.path ?? (f.source || 'no source')}{f.path ? `:${f.line}` : ''}</small>
                          </button>
                        ))}
                    </div>
                  )
                })
              )}
            </Section>
            <Section title="Variables">
              {scopes.map((s, i) => (
                <Value key={`${focus?.frame}:${s.ref}`} variable={{ name: '', value: s.name, ref: s.ref }} open={i === 0 && !s.expensive} />
              ))}
            </Section>
          </>
        )}
        <Watch />
        <Breakpoints />
      </ThinScrollbar>
    </div>
  )
}
