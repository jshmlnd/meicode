import type { DocumentSymbol, Range, SymbolInformation } from 'vscode-languageserver-protocol'
import type { TreeNode } from '../ui/tree'

export interface OutlineNode extends TreeNode {
  children?: OutlineNode[]
  kind: number
  /** Where the name is. */
  at: { line: number; column: number }
}

const before = (a: Range['start'], b: Range['start']) => a.line < b.line || (a.line === b.line && a.character <= b.character)
const holds = (outer: Range, inner: Range) => before(outer.start, inner.start) && before(inner.end, outer.end)
const place = ({ start }: Range) => ({ line: start.line + 1, column: start.character + 1 })

/** Some servers give a flat list, with the name of what each symbol is in. */
function nest(list: SymbolInformation[]): DocumentSymbol[] {
  const top: DocumentSymbol[] = []
  let inside: DocumentSymbol[] = []
  for (const { name, kind, containerName, location } of list) {
    const symbol: DocumentSymbol = { name, kind, range: location.range, selectionRange: location.range, children: [] }
    while (inside.length > 0 && !holds(inside.at(-1)!.range, location.range)) inside.pop()
    const parent = containerName ? inside.findLast((s) => s.name === containerName) : undefined
    if (parent) inside = inside.slice(0, inside.indexOf(parent) + 1)
    ;(parent?.children ?? top).push(symbol)
    inside.push(symbol)
  }
  return top
}

export function toNodes(symbols: DocumentSymbol[] | SymbolInformation[]): OutlineNode[] {
  const list = symbols.length > 0 && 'location' in symbols[0]! ? nest(symbols as SymbolInformation[]) : (symbols as DocumentSymbol[])
  const walk = (some: DocumentSymbol[], parent: string): OutlineNode[] =>
    some.map(({ name, kind, selectionRange, children }, i) => {
      const id = parent + i
      return { id, name, kind, at: place(selectionRange), ...(children?.length && { children: walk(children, `${id}/`) }) }
    })
  return walk(list, '')
}
