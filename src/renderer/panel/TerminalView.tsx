import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/button'
import { cssColor } from '../cssColor'
import { errorText } from '../errors'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

const FOCUS = 'meicode:focus-terminal'

export function showTerminal(): void {
  useStore.getState().showPanel('terminal')
  window.dispatchEvent(new Event(FOCUS))
}

type Request = { split?: boolean; name?: string; command?: string } | { type: string }
const REQUEST = 'meicode:terminal'
const request = (detail: Request) => void window.dispatchEvent(new CustomEvent(REQUEST, { detail }))
/** Opens a terminal, and types `command` into it if there is one. */
export const newTerminal = (name?: string, command?: string): void => request({ name, command })
export const splitTerminal = (): void => request({ split: true })
/** Types into the open terminal, or into a new one, and runs it. */
export const typeInTerminal = (text: string): void => request({ type: text })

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
let nextKey = WORKFLOW + 1
/** Terminals of one group are shown side by side. */
interface Item { key: number; group: number; name?: string; command?: string }
/** The shell of a terminal, once it runs. */
const shells = new Map<number, number>()
const enter = (text: string) => text.replace(/\r?\n/g, '\r').replace(/\r*$/, '\r')

export function TerminalView({ visible }: { visible: boolean }) {
  const [items, setItems] = useState<Item[]>([])
  const [active, setActive] = useState<number>()
  const [run, setRun] = useState<number>()
  const wasVisible = useRef(false)

  const group = items.find((i) => i.key === active)?.group
  const add = (item: Partial<Item> = {}) => {
    const key = nextKey++
    const added = { group: key, ...item, key }
    setItems((all) => {
      const at = all.findLastIndex((i) => i.group === added.group)
      return all.toSpliced(at < 0 ? all.length : at + 1, 0, added)
    })
    setActive(key)
  }
  const remove = (key: number) => {
    const gone = items.find((i) => i.key === key)
    const left = items.filter((i) => i.key !== key)
    setItems((all) => all.filter((i) => i.key !== key))
    setActive((a) => (a === key ? (left.findLast((i) => i.group === gone?.group) ?? left.at(-1))?.key : a))
    if (left.length === 0) useStore.getState().setPanelOpen(false)
  }

  useEffect(() => {
    const onRequest = (e: Event) => {
      const asked = (e as CustomEvent<Request>).detail
      if ('type' in asked) {
        const shell = active === undefined || active === WORKFLOW ? undefined : shells.get(active)
        if (shell === undefined) add({ command: asked.type })
        else window.meicode.pty.write(shell, enter(asked.type))
      } else add({ name: asked.name, command: asked.command, ...(asked.split && group !== undefined && { group }) })
      showTerminal()
    }
    window.addEventListener(REQUEST, onRequest)
    return () => window.removeEventListener(REQUEST, onRequest)
  })

  useEffect(() => {
    listen()
    return window.meicode.workflow.onRun((id) => {
      setRun(id)
      setItems((all) => (all.some((i) => i.key === WORKFLOW) ? all : [...all, { key: WORKFLOW, group: WORKFLOW, name: 'Workflow' }]))
      setActive(WORKFLOW)
      useStore.getState().showPanel('terminal')
    })
  }, [])

  useEffect(() => {
    if (visible && !wasVisible.current && items.length === 0) add()
    wasVisible.current = visible
  }, [visible, items.length])

  return (
    <div className="terminals" hidden={!visible}>
      <div className="terminal-hosts">
        {items.map(({ key, command, ...item }) => (
          <TerminalHost
            key={key === WORKFLOW ? `run${run}` : key}
            attach={key === WORKFLOW ? run : undefined}
            shown={item.group === group}
            focused={visible && key === active}
            command={command}
            onShell={(shell) => (shell === undefined ? shells.delete(key) : shells.set(key, shell))}
            onFocus={() => setActive(key)}
            onExit={() => remove(key)}
          />
        ))}
      </div>
      <div className="terminal-list" role="tablist" aria-label="Terminals" aria-orientation="vertical">
        <Button variant="ghost" size="sm" aria-label="New terminal" title="New Terminal" onClick={() => add()}>
          <Icon name="add" />
        </Button>
        {items.map(({ key, name = `Terminal ${key}` }) => (
          <span key={key} className="terminal-item">
            <button role="tab" aria-selected={key === active} title={name} onClick={() => setActive(key)}>
              {name}
            </button>
            <Button
              variant="ghost"
              size="sm"
              className="size-7 px-0"
              aria-label={key === WORKFLOW ? 'Kill Workflow terminal' : `Kill terminal ${key}`}
              title="Kill Terminal"
              onClick={() => remove(key)}
            >
              <Icon name="close" />
            </Button>
          </span>
        ))}
      </div>
    </div>
  )
}

/** Starts a shell, or shows the running terminal `attach`, which then stays when it ends. */
function TerminalHost(props: {
  attach?: number
  shown: boolean
  focused: boolean
  command?: string
  onShell: (id: number | undefined) => void
  onFocus: () => void
  onExit: () => void
}) {
  const { attach, shown, focused, command, onShell, onFocus, onExit } = props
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
      theme: { background: cssColor('--bg'), foreground: cssColor('--fg'), cursor: cssColor('--accent') },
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
        if (attach !== undefined) return
        onShell(created)
        if (command) pty.write(created, enter(command))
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
      onShell(undefined)
      if (id !== undefined) {
        sinks.delete(id)
        pty.kill(id)
      }
      t.dispose()
    }
  }, [])

  useEffect(() => {
    if (!focused) return
    const focus = () => term.current?.focus()
    // A commit must not pull the keyboard into the terminal.
    if (attach === undefined) focus()
    window.addEventListener(FOCUS, focus)
    return () => window.removeEventListener(FOCUS, focus)
  }, [focused])

  return <div ref={host} className="terminal-host" hidden={!shown} onFocus={onFocus} />
}
