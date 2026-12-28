import type { editor } from 'monaco-editor/editor/editor.api'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/button'
import { EmptyState } from '@/components/empty-state'
import { Inspector } from '@/components/inspector'
import { type Graph, NodeGraph } from '@/components/node-graph'
import { TextInput } from '@/components/text-input'
import { Icon } from '../ui/Icon'
import { toast } from '../ui/toast'
import { type Flow, formatFlow, nameProblem, parseFlow, removeBranch, renameBranch, setEdge, starterFlow, WORKFLOW_FILE } from '../../shared/workflow'
import { open, saveDoc } from '../editor/actions'
import { getModel } from '../editor/models'
import { errorText } from '../errors'
import { useStore } from '../store'
import { finishBranch, noteAdded, noteRenamed, setNaming, startBranch } from './actions'
import { stepSections } from './Steps'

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
      <div className="flex flex-col items-center">
        <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="workflow" />} title="This repository has no workflow yet." className="pb-5" />
        <Button onClick={() => void create()}>Create Workflow</Button>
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

  const [adding, setAdding] = useState<number>()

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
    setSelected((now) => (name === null ? undefined : now?.name === name && !fresh ? now : { key: nextKey.current++, name, fresh }))

  const add = (place?: { x: number; y: number }) => {
    let name = 'branch'
    for (let n = 2; nameProblem(flow, name); n++) name = `branch-${n}`
    const y = Math.max(0, ...flow.branches.map((b) => b.y + 90))
    edit((f) => ({ ...f, branches: [...f.branches, { name, protected: false, x: 0, y, ...place }] }))
    noteAdded(name)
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

  const steps = stepSections(flow, edit, adding, setAdding)
  const branch = flow.branches.find((b) => b.name === selected?.name)
  const saveFirst = dirty ? 'Save the workflow first' : undefined
  return (
    <div className="column workflow" onKeyDown={onKeyDown}>
      <header className="view-actions">
        <Button variant="outline" size="sm" onClick={() => add()}>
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
        <NodeGraph
          size="sm"
          label="Branches"
          className="flow-canvas"
          value={{
            nodes: flow.branches.map(({ name, x, y, protected: safe }) => ({ id: name, title: name, x, y, icon: safe && <Icon name="lock" />, description: safe ? 'Protected' : undefined })),
            edges: flow.edges
          }}
          onValueChange={(graph) => edit((f) => drawn(f, graph))}
          selected={branch?.name ?? null}
          onSelect={select}
          onRename={(name) => select(name, true)}
          onAdd={add}
        />
        <aside className="flow-side" aria-label="Workflow details">
          <Inspector
            size="sm"
            className="rounded-none border-0 bg-transparent"
            title={branch?.name ?? 'Workflow'}
            icon={<Icon name="workflow" />}
            values={{
              protected: !!branch?.protected,
              ...Object.fromEntries(flow.branches.map(({ name }) => [`into ${name}`, flow.edges.some((e) => e.from === branch?.name && e.to === name)]))
            }}
            onChange={(name, on) =>
              branch &&
              edit((f) =>
                name === 'protected'
                  ? { ...f, branches: f.branches.map((b) => (b.name === branch.name ? { ...b, protected: !!on } : b)) }
                  : setEdge(f, { from: branch.name, to: name.slice('into '.length) }, !!on)
              )
            }
            sections={[
              ...(branch && selected
                ? [{
                    title: 'Branch',
                    rows: [
                      {
                        name: 'name', label: 'Name', type: 'own' as const,
                        field: (
                          <BranchName
                            key={selected.key}
                            flow={flow}
                            name={branch.name}
                            fresh={!!selected.fresh}
                            onRename={(to) => {
                              setSelected({ ...selected, name: to })
                              noteRenamed(branch.name, to)
                              edit((f) => renameBranch(f, branch.name, to))
                            }}
                          />
                        )
                      },
                      { name: 'protected', label: 'Protected', type: 'toggle' as const },
                      ...flow.branches.filter((b) => b !== branch).map(({ name }) => ({ name: `into ${name}`, label: `Merges into ${name}`, type: 'toggle' as const }))
                    ],
                    children: (
                      <Button variant="outline" size="sm" onClick={() => edit((f) => removeBranch(f, branch.name))}>
                        Remove Branch
                      </Button>
                    )
                  }]
                : []),
              ...steps
            ]}
          />
          <p className="empty">Steps run only for git actions made in meicode.</p>
        </aside>
      </div>
    </div>
  )
}

/** The flow as it was drawn: branches moved or removed, lines drawn or removed. */
function drawn(flow: Flow, { nodes, edges }: Graph): Flow {
  const places = new Map(nodes.map((n) => [n.id, n]))
  const lines = new Set(edges.map((e) => `${e.from}\0${e.to}`))
  let next = flow
  for (const { name } of flow.branches) if (!places.has(name)) next = removeBranch(next, name)
  for (const e of next.edges) if (!lines.has(`${e.from}\0${e.to}`)) next = setEdge(next, e, false)
  for (const { from, to } of edges) if (places.has(from) && places.has(to)) next = setEdge(next, { from, to }, true)
  const moved = next.branches.some((b) => places.get(b.name)!.x !== b.x || places.get(b.name)!.y !== b.y)
  return moved ? { ...next, branches: next.branches.map((b) => ({ ...b, x: places.get(b.name)!.x, y: places.get(b.name)!.y })) } : next
}

function BranchName(props: { flow: Flow; name: string; fresh: boolean; onRename: (to: string) => void }) {
  const { flow, name, fresh, onRename } = props
  const [text, setText] = useState(name)
  const problem = text === name ? null : nameProblem(flow, text, name)
  useEffect(() => () => setNaming(false), [])
  return (
    <TextInput
      label="Branch name"
      hideLabel
      error={problem ? `"${text}" ${problem}` : undefined}
      autoFocus={fresh}
      onFocus={(e) => {
        setNaming(true)
        if (fresh) e.target.select()
      }}
      onBlur={() => setNaming(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || problem) return
        noteRenamed(name, name) // The name it has is the one that is meant.
        void saveDoc(WORKFLOW_FILE)
      }}
      value={text}
      onValueChange={(to) => {
        setText(to)
        // Applied while typing, so Ctrl+S saves what is in the box.
        if (to !== name && !nameProblem(flow, to, name)) onRename(to)
      }}
    />
  )
}
