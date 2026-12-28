import type { editor } from 'monaco-editor/editor/editor.api'
import type { TextEdit } from 'vscode-languageserver-protocol'
import { toast } from '../ui/toast'
import { errorText } from '../errors'
import { applyEdits } from '../lsp/edits'
import { clientsFor } from '../lsp/manager'
import { useShare } from '../liveshare/state'
import { useStore } from '../store'
import { minimalEdits } from './minimalEdits'
import { openDocs } from './models'
import { activeTab, docKey } from './tabs'

const LF = 1 // monaco EndOfLinePreference.LF
const LIMIT = 5000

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
  // The formatters are in the host's folder.
  if (useShare.getState().role === 'guest') return
  if (!useStore.getState().settings?.['editor.formatOnSave']) return
  try {
    await formatDoc(doc)
  } catch (e) {
    if (e instanceof Missing && told.has(e.message)) return
    if (e instanceof Missing) told.add(e.message)
    failed(doc, e)
  }
}
