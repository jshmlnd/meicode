import {
  applyEdgeChanges, applyNodeChanges, Background, Controls, type Edge, Handle, MarkerType, type Node, type NodeProps, Position, ReactFlow
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { type Flow, removeBranch, setEdge } from '../../shared/workflow'
import { Icon } from '../ui/Icon'

type BranchNode = Node<{ protected: boolean }, 'branch'>

function Branch({ id, data }: NodeProps<BranchNode>) {
  return (
    <div className="flow-node">
      <Handle type="target" position={Position.Left} />
      {data.protected && <Icon name="lock" />}
      {id}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

const nodeTypes = { branch: Branch }
const edgeId = (from: string, to: string) => `${from} → ${to}`

export function Canvas(props: {
  flow: Flow
  selected: string | null
  onSelect: (name: string | null) => void
  edit: (change: (f: Flow) => Flow) => void
}) {
  const { flow, selected, onSelect, edit } = props
  const host = useRef<HTMLDivElement>(null)
  // Kept apart from the flow, so a drag writes once, when it ends.
  const [nodes, setNodes] = useState<BranchNode[]>([])
  const [edges, setEdges] = useState<Edge[]>([])

  useEffect(() => {
    setNodes((old) =>
      flow.branches.map((b) => ({
        ...old.find((n) => n.id === b.name),
        id: b.name,
        type: 'branch',
        position: { x: b.x, y: b.y },
        data: { protected: b.protected },
        selected: b.name === selected,
        ariaLabel: b.protected ? `${b.name}, protected` : b.name
      }))
    )
  }, [flow, selected])

  useEffect(() => {
    setEdges((old) => {
      const unique = new Map(flow.edges.map((e) => [edgeId(e.from, e.to), e]))
      return [...unique].map(([id, { from, to }]) => ({
        ...old.find((e) => e.id === id),
        id,
        source: from,
        target: to,
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
        ariaLabel: `${from} merges into ${to}`
      }))
    })
  }, [flow])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return
    const goneNodes = nodes.filter((n) => n.selected)
    const goneEdges = edges.filter((x) => x.selected)
    if (goneNodes.length + goneEdges.length === 0) return
    edit((f) => {
      const left = goneEdges.reduce((acc, x) => setEdge(acc, { from: x.source, to: x.target }, false), f)
      return goneNodes.reduce((acc, n) => removeBranch(acc, n.id), left)
    })
    // The focused branch is gone; Ctrl+Z must still reach this tab.
    host.current?.focus()
  }

  return (
    <div ref={host} className="flow-canvas" tabIndex={-1} onKeyDown={onKeyDown}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        // React Flow listens for these in the whole window, so typing in a file would reach the canvas.
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        panActivationKeyCode={null}
        zoomActivationKeyCode={null}
        isValidConnection={(c) => c.source !== c.target}
        onConnect={(c) => edit((f) => setEdge(f, { from: c.source, to: c.target }, true))}
        onEdgesChange={(changes) => setEdges((old) => applyEdgeChanges(changes.filter((c) => c.type !== 'remove'), old))}
        onNodesChange={(changes) => {
          setNodes((old) => applyNodeChanges(changes.filter((c) => c.type !== 'remove'), old))
          const moved = new Map(
            changes.flatMap((c) => (c.type === 'position' && !c.dragging && c.position ? [[c.id, c.position] as const] : []))
          )
          if (moved.size > 0) {
            edit((f) => ({
              ...f,
              branches: f.branches.map((b) => {
                const to = moved.get(b.name)
                return to ? { ...b, x: Math.round(to.x), y: Math.round(to.y) } : b
              })
            }))
          }
          for (const c of changes) {
            if (c.type === 'select' && c.selected) onSelect(c.id)
            else if (c.type === 'select' && c.id === selected && !changes.some((x) => x.type === 'select' && x.selected)) onSelect(null)
          }
        }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}
