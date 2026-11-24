import type { editor } from 'monaco-editor/editor/editor.api'
import type { TextEdit } from 'vscode-languageserver-protocol'
import { toast } from 'zjkm-ui/toaster'
import { errorText } from '../errors'
import { applyEdits } from '../lsp/edits'
import { clientsFor } from '../lsp/manager'
import { hunksBetween } from '../scm/hunks'
import { useStore } from '../store'
import { openDocs } from './models'
import { activeTab, docKey } from './tabs'

const LF = 1 // monaco EndOfLinePreference.LF
const LIMIT = 5000
const ALL = { startLineNumber: 1, startColumn: 1, endLineNumber: Number.MAX_SAFE_INTEGER, endColumn: 1 }

/** Touches only the lines that differ, so cursors stay where they are. */
export function minimalEdits(before: string, after: string): editor.IIdentifiedSingleEditOperation[] {
  const hunks = hunksBetween(before, after)
  if (!hunks) return [{ range: ALL, text: after }]
  const [old, now] = [before.split('\n'), after.split('\n')]
  const endOf = (line: number) => ({ line: line + 1, column: old[line]!.length + 1 })
  return hunks.map(({ oldStart, oldCount, newStart, newCount }) => {
    const lines = now.slice(newStart, newStart + newCount)
    const oldEnd = oldStart + oldCount
    const between = (a: { line: number; column: number }, b: { line: number; column: number }) => ({
      startLineNumber: a.line, startColumn: a.column, endLineNumber: b.line, endColumn: b.column
    })
    const start = { line: oldStart + 1, column: 1 }
    if (oldEnd < old.length) return { range: between(start, { line: oldEnd + 1, column: 1 }), text: lines.map((l) => l + '\n').join('') }
    // The last line has no line break after it, so the one before it goes or comes.
    const end = endOf(old.length - 1)
    if (oldStart === 0) return { range: between(start, end), text: lines.join('\n') }
    return { range: between(endOf(oldStart - 1), end), text: lines.map((l) => '\n' + l).join('') }
  })
}

class Missing extends Error {}

/** The text a formatter makes of it; null when there is none. */
async function formatted(doc: string, model: editor.ITextModel): Promise<string | null> {
  const text = model.getValue(LF)
  const server = clientsFor(doc).find((c) => c.capabilities!.documentFormattingProvider)
  const program = await window.meicode.format.with(doc, text, !!server)
  if (program && 'text' in program) return program.text
  // The repo chose it; the server would format differently.
  if (program) throw new Missing(`It needs a program. Install it with: ${program.missing}`)
  if (server) {
    const { tabSize, insertSpaces } = model.getOptions()
    const late = new Promise<null>((r) => setTimeout(() => r(null), LIMIT))
    const edits = await Promise.race([
      server.request<TextEdit[]>('textDocument/formatting', { textDocument: { uri: server.uri(doc) }, options: { tabSize, insertSpaces } }), late
    ])
    return edits ? applyEdits(text, edits) : text
  }
  return null
}

export async function formatDoc(doc: string): Promise<'formatted' | 'unchanged' | 'none'> {
  const model = openDocs().find((d) => d.doc === doc)?.model
  if (!model || doc.startsWith(':')) return 'none'
  const version = model.getVersionId()
  const text = await formatted(doc, model)
  if (text === null) return 'none'
  // Typed meanwhile: it is the format of another text.
  if (model.isDisposed() || model.getVersionId() !== version || text === model.getValue(LF)) return 'unchanged'
  model.pushStackElement()
  model.pushEditOperations([], minimalEdits(model.getValue(LF), text), () => null)
  model.pushStackElement()
  return 'formatted'
}

const failed = (doc: string, e: unknown) => void toast(`Could not format ${doc}`, { description: errorText(e) })

export async function formatActive(): Promise<void> {
  const tab = activeTab(useStore.getState().editor)
  const doc = tab && docKey(tab)
  if (!doc) return
  try {
    if ((await formatDoc(doc)) === 'none') toast('No formatter for this file.')
  } catch (e) {
    failed(doc, e)
  }
}

const told = new Set<string>()

/** Whatever happens, the save goes on. */
export async function formatForSave(doc: string): Promise<void> {
  if (!useStore.getState().settings?.['editor.formatOnSave']) return
  try {
    await formatDoc(doc)
  } catch (e) {
    if (e instanceof Missing && told.has(e.message)) return
    if (e instanceof Missing) told.add(e.message)
    failed(doc, e)
  }
}
