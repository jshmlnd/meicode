import { useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentSymbol, SymbolInformation } from 'vscode-languageserver-protocol'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { openText } from '../editor/actions'
import { onDocEvent } from '../editor/models'
import { activeTab, docKey } from '../editor/tabs'
import { clientsFor, useLanguages } from '../lsp/manager'
import { useStore } from '../store'
import { Tree, type TreeNode } from '../ui/tree'
import { type OutlineNode, toNodes } from './nodes'

const DELAY = 500
/** By LSP's kinds, which start at 1 with File. */
const LETTERS = ' FMNPCmpfcEIƒvK"#b[{kNe§Sτ+T'
const icon = (kind: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><text x="8" y="12" text-anchor="middle" font-family="Consolas" font-size="12" fill="#ff6cb3">${
      { '"': '&quot;', '&': '&amp;', '<': '&lt;' }[LETTERS[kind] ?? ' '] ?? LETTERS[kind] ?? ' '
    }</text></svg>`
  )}`

const folders = (nodes: OutlineNode[]): string[] => nodes.flatMap((n) => (n.children ? [n.id, ...folders(n.children)] : []))

export function Outline() {
  const doc = useStore((s) => {
    const tab = activeTab(s.editor)
    return tab && tab.kind !== 'workflow' ? docKey(tab) : null
  })
  const visible = useStore((s) => s.rightOpen && s.rightTab === 'outline')
  const ready = useLanguages((s) => s.ready)
  const trusted = useLanguages((s) => s.trusted)
  const [shown, setShown] = useState<{ doc: string; nodes: OutlineNode[] } | null>(null)
  // What was closed, by document; everything starts open.
  const closed = useRef(new Map<string, ReadonlySet<string>>())
  const [, redraw] = useState(0)

  useEffect(() => {
    if (!visible || !doc) return
    let stale = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const client = clientsFor(doc).find((c) => c.capabilities!.documentSymbolProvider)
      const symbols = await client?.request<DocumentSymbol[] | SymbolInformation[]>('textDocument/documentSymbol', { textDocument: { uri: client.uri(doc) } })
      if (!stale) setShown(symbols ? { doc, nodes: toNodes(symbols) } : null)
    }
    void load()
    const stop = onDocEvent((e) => {
      if (e.doc !== doc || e.type === 'close') return
      clearTimeout(timer)
      timer = setTimeout(() => void load(), DELAY)
    })
    return () => {
      stale = true
      clearTimeout(timer)
      stop()
    }
  }, [doc, visible, ready, trusted])

  const nodes = shown?.doc === doc ? shown?.nodes : undefined
  const all = useMemo(() => folders(nodes ?? []), [nodes])
  if (!doc || !nodes || nodes.length === 0) return <p className="empty">No outline for this file.</p>
  const shut = closed.current.get(doc) ?? new Set()

  const onToggle = (id: string, open: boolean) => {
    const next = new Set(shut)
    if (open) next.delete(id)
    else next.add(id)
    closed.current.set(doc, next)
    redraw((n) => n + 1)
  }
  return (
    <ThinScrollbar label="Outline" className="fill">
      <Tree
        label="Outline"
        nodes={nodes}
        expanded={new Set(all.filter((id) => !shut.has(id)))}
        onToggle={onToggle}
        onSelect={(node: TreeNode) => openText({ kind: 'file', path: doc }, (node as OutlineNode).at)}
        iconFor={(node) => icon((node as OutlineNode).kind)}
      />
    </ThinScrollbar>
  )
}
