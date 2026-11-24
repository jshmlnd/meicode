import type { TextEdit, WorkspaceEdit } from 'vscode-languageserver-protocol'
import { toast } from 'zjkm-ui/toaster'
import { openDocs } from '../editor/models'
import { errorText } from '../errors'
import { toRange } from './convert'
import { toWorkspacePath } from './manager'

const LF = 1 // monaco EndOfLinePreference.LF

/** Throws, rather than guess, when an edit does not fit the text. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  const starts = [0]
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  const offset = ({ line, character }: { line: number; character: number }) => {
    // One line past the last is how servers say "to the end".
    if (line === starts.length && character === 0) return text.length
    const start = starts[line]
    if (start === undefined || !(character >= 0)) throw new Error('An edit is outside the text.')
    return Math.min(start + character, (starts[line + 1] ?? text.length + 1) - 1)
  }
  const placed = edits.map((e, order) => {
    const [from, to] = [offset(e.range.start), offset(e.range.end)]
    if (to < from) throw new Error('An edit is outside the text.')
    return { from, to, order, newText: e.newText.replaceAll('\r\n', '\n') }
  })
  // Inserts come before a replacement at the same place, in the order given.
  placed.sort((a, b) => a.from - b.from || a.to - b.to || a.order - b.order)
  let result = ''
  let at = 0
  for (const { from, to, newText } of placed) {
    if (from < at) throw new Error('The edits overlap.')
    result += text.slice(at, from) + newText
    at = to
  }
  return result + text.slice(at)
}

export const versionsNow = (): Map<string, number> => new Map(openDocs().map(({ doc, model }) => [doc, model.getVersionId()]))

class Refused extends Error {}

/** By file; adds the versions the server names. */
function collect(edit: WorkspaceEdit, versions: Map<string, number>): Map<string, TextEdit[]> {
  const files = new Map<string, TextEdit[]>()
  const add = (uri: string, edits: TextEdit[]) => {
    const path = toWorkspacePath(uri)
    if (!path) throw new Error('It would change files outside the opened folder.')
    files.set(path, [...(files.get(path) ?? []), ...edits])
    return path
  }
  for (const change of edit.documentChanges ?? []) {
    if (!('textDocument' in change)) throw new Error('It would create, rename or delete files.')
    const path = add(change.textDocument.uri, change.edits as TextEdit[])
    const version = change.textDocument.version
    if (typeof version === 'number') versions.set(path, version)
  }
  for (const [uri, edits] of Object.entries(edit.changes ?? {})) add(uri, edits)
  return files
}

/**
 * Open files change unsaved, others on disk. `versions` is what the edit was made for: text typed since then is never
 * changed by it. False if it was not, or not all, done; the owner was told.
 */
export async function applyWorkspaceEdit(edit: WorkspaceEdit, versions: Map<string, number>): Promise<boolean> {
  try {
    const known = new Map(versions)
    const files = collect(edit, known)
    const open = () => openDocs().filter((d) => files.has(d.doc))
    const requireSame = () => {
      for (const { doc, model } of open()) {
        if (known.has(doc) && model.getVersionId() !== known.get(doc)) throw new Refused('The file changed meanwhile. Try again.')
      }
    }
    requireSame()
    for (const { doc, model } of open()) applyEdits(model.getValue(LF), files.get(doc)!)
    const closed = []
    const { fs } = window.meicode
    for (const [path, edits] of files) {
      if (open().some((d) => d.doc === path)) continue
      const content = await fs.read(path)
      if (content.kind !== 'text') throw new Error(`${path} is not text.`)
      closed.push({ path, content, text: applyEdits(content.text, edits) })
    }
    requireSame()
    for (const { path, content, text } of closed) {
      if ('conflict' in (await fs.write(path, text, content.eol, content.bom, content.stamp))) {
        throw new Refused(`${path} changed meanwhile. The change was stopped there.`)
      }
    }
    requireSame()
    for (const { doc, model } of open()) {
      if (closed.some((c) => c.path === doc)) continue
      // One undo takes it back.
      model.pushStackElement()
      model.pushEditOperations([], files.get(doc)!.map((e) => ({ range: toRange(e.range), text: e.newText })), () => null)
      model.pushStackElement()
    }
    const saved = closed.length === 0 ? '' : ` ${closed.length} that ${closed.length === 1 ? 'was' : 'were'} not open ${closed.length === 1 ? 'is' : 'are'} saved.`
    if (files.size > 1 || saved) toast(`Changed ${files.size} file${files.size === 1 ? '' : 's'}.${saved}`)
    return true
  } catch (e) {
    toast(e instanceof Refused ? e.message : `The change could not be made. ${errorText(e)}`)
    return false
  }
}
