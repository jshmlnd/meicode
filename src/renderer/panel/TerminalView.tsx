import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { errorText } from '../errors'
import { terminalColors } from '../extensions/theme'
import { useDebug } from '../debug/state'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

const FOCUS = 'meicode:focus-terminal'

export function showTerminal(): void {
  useStore.getState().showPanel('terminal')
  window.dispatchEvent(new Event(FOCUS))
}

// A new shell can print before the renderer learns its id, so data waits here until the view is attached.
const sinks = new Map<number, (data: string) => void>()
const early = new Map<number, string[]>()
let listening = false
function listen(): void {
  if (listening) return
  listening = true
  window.meicode.pty.onData((id, data) => {
    const sink = sinks.get(id)
    if (sink) sink(data)
    else early.set(id, [...(early.get(id) ?? []), data])
  })
}

/** The terminal that shows workflow steps. */
const WORKFLOW = 0
/** The terminal of the program being debugged. */
const DEBUG = -1
let nextKey = WORKFLOW + 1

export function TerminalView({ visible }: { visible: boolean }) {
  const [keys, setKeys] = useState<number[]>([])
  const [active, setActive] = useState<number>()
  const [run, setRun] = useState<number>()
  const wasVisible = useRef(false)
  const debugId = useDebug((s) => s.terminal)
  const [debugRun, setDebugRun] = useState<number>()
  useEffect(() => {
    if (debugId === null) return
    setDebugRun(debugId)
    setKeys((k) => (k.includes(DEBUG) ? k : [...k, DEBUG]))
    setActive(DEBUG)
    useStore.getState().showPanel('terminal')
  }, [debugId])

  const add = () => {
    const key = nextKey++
    setKeys((k) => [...k, key])
    setActive(key)
  }
  const remove = (key: number) => {
    const left = keys.filter((k) => k !== key)
    setKeys((k) => k.filter((x) => x !== key))
    setActive((a) => (a === key ? left.at(-1) : a))
    if (left.length === 0) useStore.getState().setPanelOpen(false)
  }

  useEffect(() => {
    listen()
    return window.meicode.workflow.onRun((id) => {
      setRun(id)
      setKeys((k) => (k.includes(WORKFLOW) ? k : [...k, WORKFLOW]))
      setActive(WORKFLOW)
      useStore.getState().showPanel('terminal')
    })
  }, [])

  useEffect(() => {
    if (visible && !wasVisible.current && keys.length === 0) add()
    wasVisible.current = visible
  }, [visible, keys.length])

  return (
    <div className="terminals" hidden={!visible}>
      <div className="terminal-hosts">
        {keys.map((key) => (
          <TerminalHost
            key={key === WORKFLOW ? `run${run}` : key === DEBUG ? `debug${debugRun}` : key}
            attach={key === WORKFLOW ? run : key === DEBUG ? debugRun : undefined}
            active={key === active}
            visible={visible && key === active}
            onExit={() => remove(key)}
          />
        ))}
      </div>
      <div className="terminal-list" role="tablist" aria-label="Terminals" aria-orientation="vertical">
        <button aria-label="New terminal" title="New Terminal" onClick={add}>
          <Icon name="add" />
        </button>
        {keys.map((key) => (
          <span key={key} className="terminal-item">
            <button role="tab" aria-selected={key === active} onClick={() => setActive(key)}>
              {key === WORKFLOW ? 'Workflow' : key === DEBUG ? 'Debug' : `Terminal ${key}`}
            </button>
            <button aria-label={key === WORKFLOW ? 'Kill Workflow terminal' : key === DEBUG ? 'Kill Debug terminal' : `Kill terminal ${key}`} title="Kill Terminal" onClick={() => remove(key)}>
              <Icon name="close" />
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}

/** Starts a shell, or shows the running terminal `attach`, which then stays when it ends. */
function TerminalHost(props: { attach?: number; active: boolean; visible: boolean; onExit: () => void }) {
  const { attach, active, visible, onExit } = props
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(null)
  const exit = useRef(onExit)
  exit.current = onExit

  useEffect(() => {
    const el = host.current!
    const t = new Terminal({
      fontFamily: 'Cascadia Mono, Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      // Each step starts by clearing the screen; the one before it stays above.
      scrollOnEraseInDisplay: attach !== undefined,
      theme: terminalColors(useStore.getState().theme),
      windowsPty: { backend: 'conpty' }
    })
    term.current = t
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.open(el)
    // Returning false leaves the key to the browser, whose copy and paste events xterm handles.
    t.attachCustomKeyEventHandler((e) => {
      const copy = e.key.toLowerCase() === 'c' && t.hasSelection()
      const paste = e.key.toLowerCase() === 'v'
      return !(e.ctrlKey && !e.altKey && (copy || paste))
    })
    const fitNow = () => {
      // A hidden terminal has no size to fit to.
      if (el.offsetWidth > 0 && el.offsetHeight > 0) fit.fit()
    }
    fitNow()
    listen()

    let id: number | undefined
    let gone = false
    const { pty } = window.meicode
    const stopExit = pty.onExit((exited) => exited === id && attach === undefined && exit.current())
    ;(attach === undefined ? pty.create(t.cols, t.rows) : Promise.resolve(attach)).then(
      (created) => {
        if (gone) return pty.kill(created)
        id = created
        sinks.set(created, (data) => t.write(data))
        early.get(created)?.forEach((data) => t.write(data))
        early.delete(created)
        pty.resize(created, t.cols, t.rows)
      },
      (e: unknown) => t.write(`Could not start the shell. ${errorText(e)}`)
    )
    t.onData((data) => id !== undefined && pty.write(id, data))
    t.onResize(({ cols, rows }) => id !== undefined && pty.resize(id, cols, rows))
    const observer = new ResizeObserver(fitNow)
    observer.observe(el)

    return () => {
      gone = true
      observer.disconnect()
      stopExit()
      if (id !== undefined) {
        sinks.delete(id)
        pty.kill(id)
      }
      t.dispose()
    }
  }, [])

  const theme = useStore((s) => s.theme)
  useEffect(() => {
    if (term.current) term.current.options.theme = terminalColors(theme)
  }, [theme])

  useEffect(() => {
    if (!visible) return
    const focus = () => term.current?.focus()
    // A commit must not pull the keyboard into the terminal.
    if (attach === undefined) focus()
    window.addEventListener(FOCUS, focus)
    return () => window.removeEventListener(FOCUS, focus)
  }, [visible])

  return <div ref={host} className="terminal-host" hidden={!active} />
}
