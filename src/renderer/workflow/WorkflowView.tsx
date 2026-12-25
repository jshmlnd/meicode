import type { editor } from 'monaco-editor/editor/editor.api'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/button'
import { Scrollbar } from '@/components/scrollbar'
import { Switch } from '@/components/switch'
import { TextInput } from '@/components/text-input'
import { toast } from '../ui/toast'
import { type Flow, formatFlow, nameProblem, parseFlow, removeBranch, renameBranch, setEdge, starterFlow } from '../../shared/workflow'
import { open } from '../editor/actions'
import { getModel } from '../editor/models'
import { errorText } from '../errors'
import { useStore } from '../store'
import { finishBranch, startBranch } from './actions'
import { Canvas } from './Canvas'
import { Steps } from './Steps'

const LF = 1 // monaco EndOfLinePreference.LF
// Monaco's models have these, but its types leave them out.
type Model = editor.ITextModel & { undo(): void; redo(): void }

/** Edits the same document as a text tab of the file, so saving and conflicts work the same. */
export function WorkflowView({ path }: { path: string }) {
  const [model, setModel] = useState<Model | 'missing'>()
  const [editable, setEditable] = useState(true)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let stale = false
    let missing = false
    const load = () =>
      getModel(path).then(
        (m) => {
          if (stale) return
          missing = false
          if (typeof m === 'string') setError('It is not text, or it is too large.')
          else setModel(m as Model)
        },
        (e: unknown) => {
          if (stale) return
          missing = /ENOENT/.test(errorText(e))
          if (missing) setModel('missing')
          else setError(errorText(e))
        }
      )
    void load()
    window.meicode.workflow.load().then(
      (w) => !stale && setEditable(w.editable),
      () => {}
    )
    const stop = window.meicode.fs.onEvent(() => void (missing && load()))
    return () => {
      stale = true
      stop()
    }
  }, [path])

  const create = async () => {
    const { fs, git } = window.meicode
    try {
      const branches = await git.branches().catch(() => [])
      const main = ['main', 'master'].find((n) => branches.some((b) => b.name === n)) ?? branches.find((b) => b.current)?.name ?? 'main'
      await fs.createDir(path.slice(0, path.lastIndexOf('/'))).catch(() => {}) // it may be there already
      await fs.write(path, formatFlow(starterFlow(main)), '\n', false)
      setModel((await getModel(path)) as Model)
    } catch (e) {
      toast('Could not create the workflow', { description: errorText(e) })
    }
  }

  if (!editable) return <p className="empty">Open the repository's top folder to edit its workflow.</p>
  if (error) return <p className="empty">Could not open the workflow. {error}</p>
  if (!model) return null
  if (model === 'missing') {
    return (
      <div className="empty">
        <p>This repository has no workflow yet.</p>
        <Button className="mt-3" onClick={() => void create()}>
          Create Workflow
        </Button>
      </div>
    )
  }
  return <Editor path={path} model={model} />
}

function Editor({ path, model }: { path: string; model: Model }) {
  const [text, setText] = useState(() => model.getValue(LF))
  const [selected, setSelected] = useState<{ key: number; name: string; fresh?: boolean }>()
  const nextKey = useRef(1)
  const dirty = useStore((s) => s.dirty.includes(path))
  const busy = useStore((s) => s.gitBusy)

  useEffect(() => {
    setText(model.getValue(LF))
    const typing = model.onDidChangeContent(() => setText(model.getValue(LF)))
    return () => typing.dispose()
  }, [model])

  const { flow, problem } = useMemo(() => {
    try {
      return { flow: parseFlow(text) }
    } catch (e) {
      return { problem: (e as Error).message }
    }
  }, [text])

  if (!flow) {
    return (
      <div className="empty">
        <p>The workflow file cannot be read. {problem}</p>
        <Button className="mt-3" onClick={() => open({ kind: 'file', path })}>
          Open as Text
        </Button>
      </div>
    )
  }

  const edit = (change: (f: Flow) => Flow) => {
    const before = model.getValue(LF)
    const current = parseFlow(before)
    const next = change(current)
    if (next === current) return
    // One undo takes back one change.
    model.pushStackElement()
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: formatFlow(next) }], () => null)
    model.pushStackElement()
  }

  const select = (name: string | null, fresh = false) =>
    setSelected((now) => (name === null ? undefined : now?.name === name ? now : { key: nextKey.current++, name, fresh }))

  const add = () => {
    let name = 'branch'
    for (let n = 2; nameProblem(flow, name); n++) name = `branch-${n}`
    const y = Math.max(0, ...flow.branches.map((b) => b.y + 90))
    edit((f) => ({ ...f, branches: [...f.branches, { name, protected: false, x: 0, y }] }))
    select(name, true)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return
    const key = e.key.toLowerCase()
    if (key === 'z' && !e.shiftKey) model.undo()
    else if (key === 'y' || key === 'z') model.redo()
    else return
    e.preventDefault()
  }

  const branch = flow.branches.find((b) => b.name === selected?.name)
  const saveFirst = dirty ? 'Save the workflow first' : undefined
  return (
    <div className="column workflow" onKeyDown={onKeyDown}>
      <header className="view-actions">
        <Button variant="outline" size="sm" onClick={add}>
          Add Branch
        </Button>
        <Button variant="outline" size="sm" className="push" disabled={dirty || !!busy} title={saveFirst} onClick={() => void startBranch()}>
          Start…
        </Button>
        <Button variant="outline" size="sm" disabled={dirty || !!busy} title={saveFirst} onClick={() => void finishBranch()}>
          Finish
        </Button>
      </header>
      <div className="flow-row">
        <Canvas flow={flow} selected={branch?.name ?? null} onSelect={select} edit={edit} />
        <aside className="flow-side column" aria-label="Workflow details">
          <Scrollbar variant="gooey" autoHide label="Workflow details" className="fill">
            {branch && selected && (
              <section className="flow-branch" aria-label="Branch">
                <BranchName
                  key={selected.key}
                  flow={flow}
                  name={branch.name}
                  fresh={!!selected.fresh}
                  onRename={(to) => {
                    setSelected({ ...selected, name: to })
                    edit((f) => renameBranch(f, branch.name, to))
                  }}
                />
                <Switch
                  variant="gooey"
                  size="sm"
                  label="Protected"
                  checked={branch.protected}
                  onCheckedChange={(on) =>
                    edit((f) => ({ ...f, branches: f.branches.map((b) => (b.name === branch.name ? { ...b, protected: on } : b)) }))
                  }
                />
                {flow.branches
                  .filter((b) => b !== branch)
                  .map(({ name }) => (
                    <Switch
                      key={name}
                      variant="gooey"
                      size="sm"
                      label={`Merges into ${name}`}
                      checked={flow.edges.some((e) => e.from === branch.name && e.to === name)}
                      onCheckedChange={(on) => edit((f) => setEdge(f, { from: branch.name, to: name }, on))}
                    />
                  ))}
                <Button variant="outline" size="sm" onClick={() => edit((f) => removeBranch(f, branch.name))}>
                  Remove Branch
                </Button>
              </section>
            )}
            <Steps flow={flow} edit={edit} />
          </Scrollbar>
        </aside>
      </div>
    </div>
  )
}

function BranchName(props: { flow: Flow; name: string; fresh: boolean; onRename: (to: string) => void }) {
  const { flow, name, fresh, onRename } = props
  const [text, setText] = useState(name)
  const problem = text === name ? null : nameProblem(flow, text, name)
  return (
    <TextInput
      label="Branch name"
      error={problem ? `"${text}" ${problem}` : undefined}
      autoFocus={fresh}
      onFocus={(e) => fresh && e.target.select()}
      value={text}
      onValueChange={(to) => {
        setText(to)
        // Applied while typing, so Ctrl+S saves what is in the box.
        if (to !== name && !nameProblem(flow, to, name)) onRename(to)
      }}
    />
  )
}
