import { useEffect } from 'react'
import { Button } from '@/components/button'
import { FileTree, type FileTreeNode } from '@/components/file-tree'
import { Scrollbar } from '@/components/scrollbar'
import { Tooltip } from '@/components/tooltip'
import type { Variable } from '../../shared/api'
import { allCommands, keyOf, runCommand } from '../commands'
import { open } from '../editor/actions'
import { Icon, type IconName } from '../ui/Icon'
import { chooseFrame, loadInside, setBreakpoints, useDebug } from './state'

/** The tree draws a file's icon where there is none. */
const NO_ICON = <></>

export function DebugView() {
  const { status, reason, frames, frame, scopes, inside, opened, breakpoints } = useDebug()
  const missing: number[] = []
  const toNodes = (variables: Variable[], parent: string): FileTreeNode[] => {
    const used = new Map<string, number>()
    return variables.map(({ name, value, ref }) => {
      const nth = used.get(name) ?? 0
      used.set(name, nth + 1)
      const id = `${parent}${name}${nth ? `#${nth}` : ''}`
      const isOpen = opened.has(id)
      if (ref && isOpen && !inside[ref]) missing.push(ref)
      return {
        // What screen readers say, so with the value.
        id, name: value ? `${name}: ${value}` : name, icon: NO_ICON,
        children: ref ? (isOpen ? toNodes(inside[ref] ?? [], `${id}/`) : []) : undefined,
        content: (
          <span className="truncate" title={value}>
            {name}
            {value && <span className="opacity-70">{`: ${value}`}</span>}
          </span>
        )
      }
    })
  }
  const variables = toNodes(scopes, '')
  useEffect(() => missing.forEach((ref) => void loadInside(ref)), [missing.join()])

  const paused = status === 'paused'
  const button = (id: string, label: string, icon: IconName, disabled = false) => {
    const key = keyOf(allCommands().find((c) => c.id === id)!)
    return (
    <Tooltip variant="gooey" label={key ? `${label} (${key})` : label}>
      <Button variant="ghost" size="sm" className="w-8 px-0" aria-label={label} disabled={disabled} onClick={() => runCommand(id)}>
        <Icon name={icon} />
      </Button>
    </Tooltip>
    )
  }
  const points = Object.entries(breakpoints).flatMap(([path, lines]) => lines.map((line) => ({ path, line })))
  return (
    <Scrollbar variant="gooey" autoHide label="Run and Debug" className="fill">
      <div className="debug-view">
        {status === 'idle' ? (
          <>
            <Button onClick={() => runCommand('debug.start')}>Start Debugging</Button>
            <p className="empty">Runs the open JavaScript, TypeScript or Python file, or a configuration from .vscode/launch.json.</p>
          </>
        ) : (
          <>
            <div role="toolbar" aria-label="Debug" className="flex flex-wrap">
              {paused ? button('debug.start', 'Continue', 'play') : button('debug.pause', 'Pause', 'pause', status === 'starting')}
              {button('debug.over', 'Step Over', 'stepOver', !paused)}
              {button('debug.into', 'Step Into', 'stepInto', !paused)}
              {button('debug.out', 'Step Out', 'stepOut', !paused)}
              {button('debug.restart', 'Restart', 'restart')}
              {button('debug.stop', 'Stop', 'stop')}
            </div>
            <p role="status" className="empty">{status === 'starting' ? 'Starting…' : paused ? reason || 'Paused' : 'Running'}</p>
          </>
        )}
        {scopes.length > 0 && (
          <>
            <h3>Variables</h3>
            <FileTree
              variant="gooey"
              label="Variables"
              nodes={variables}
              open={opened}
              onOpenChange={(id, on) => useDebug.setState((s) => ({ opened: new Set(on ? [...s.opened, id] : [...s.opened].filter((x) => x !== id)) }))}
            />
          </>
        )}
        {frames.length > 0 && (
          <>
            <h3>Call Stack</h3>
            <FileTree
              variant="gooey"
              label="Call stack"
              value={frame ? String(frame.id) : undefined}
              nodes={frames.map((f) => {
                const place = f.label ? '' : ` ${(f.path ?? f.source).split(/[\\/]/).pop()}:${f.line}`
                return {
                  id: String(f.id), name: f.name + place, icon: NO_ICON,
                  content: (
                    <span className="truncate" title={f.source}>
                      {f.name}
                      <span className="opacity-70">{place}</span>
                    </span>
                  )
                }
              })}
              open={new Set()}
              onOpenChange={() => {}}
              onValueChange={(id) => {
                const f = frames.find((x) => String(x.id) === id)
                if (f && !f.label && paused) chooseFrame(f).catch(() => {})
              }}
            />
          </>
        )}
        <h3>Breakpoints</h3>
        {points.length === 0 && <p className="empty">None. Click left of a line number, or press F9.</p>}
        {points.map(({ path, line }) => (
          <div key={`${path}:${line}`} className="scm-row">
            <button className="scm-file" title={path} onClick={() => open({ kind: 'file', path }, { line, column: 1 })}>
              {`${path}:${line}`}
            </button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 px-0"
              aria-label={`Remove the breakpoint at ${path}:${line}`}
              onClick={() => setBreakpoints(path, breakpoints[path]!.filter((l) => l !== line))}
            >
              <Icon name="close" />
            </Button>
          </div>
        ))}
      </div>
    </Scrollbar>
  )
}
