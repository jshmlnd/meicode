import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Box, Braces, Brackets, File, Hash, KeyRound, List, Lock, Package, Parentheses, Plus, Shapes, Tag, Text, ToggleLeft, Variable, Zap } from 'lucide-react'
import type { DocumentSymbol, SymbolInformation } from 'vscode-languageserver-protocol'
import { FileTree } from '@/components/file-tree'
import { Scrollbar } from '@/components/scrollbar'
import { openText } from '../editor/actions'
import { onDocEvent } from '../editor/models'
import { activeTab, docKey } from '../editor/tabs'
import { clientsFor, useLanguages } from '../lsp/manager'
import { useStore } from '../store'
import { type OutlineNode, toNodes } from './nodes'

const DELAY = 500
const [Method, Value, Type] = [<Parentheses />, <Variable />, <Shapes />]
/** By LSP's kinds, which start at 1 with File. */
const ICONS: ReactNode[] = [
  <File />, <File />, <Package />, <Braces />, <Package />, <Box />, Method, <Tag />, <Tag />, Method, <List />, Type, Method, Value, <Lock />,
  <Text />, <Hash />, <ToggleLeft />, <Brackets />, <Braces />, <KeyRound />, <Ban />, <List />, <Box />, <Zap />, <Plus />, Type
]
const withIcon = (n: OutlineNode): OutlineNode => ({ ...n, icon: ICONS[n.kind] ?? Type, children: n.children?.map(withIcon) })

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
      if (!stale) setShown(symbols ? { doc, nodes: toNodes(symbols).map(withIcon) } : null)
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
    <Scrollbar autoHide label="Outline" className="fill">
      <FileTree
        className="px-2"
        label="Outline"
        nodes={nodes}
        open={new Set(all.filter((id) => !shut.has(id)))}
        onOpenChange={onToggle}
        onValueChange={(_, node) => openText({ kind: 'file', path: doc }, (node as OutlineNode).at)}
      />
    </Scrollbar>
  )
}
