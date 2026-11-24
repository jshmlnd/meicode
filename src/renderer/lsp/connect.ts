import type { editor } from 'monaco-editor/editor/editor.api'
import { KeyCode, KeyMod } from 'monaco-editor/editor/editor.api'
import type { Location } from 'vscode-languageserver-protocol'
import { toast } from 'zjkm-ui/toaster'
import type { SearchMatch } from '../../shared/api'
import { open } from '../editor/actions'
import { docFor, openDocs } from '../editor/models'
import { errorText } from '../errors'
import { monaco, setupMonaco } from '../monaco/setup'
import { showMatches } from '../search/SearchView'
import { applyWorkspaceEdit, versionsFor } from './edits'
import { clientsFor, connectLanguages, setLspHooks, toWorkspacePath } from './manager'
import { registerFor, registerLspCommands } from './providers'

const LF = 1 // monaco EndOfLinePreference.LF

async function linesOf(path: string): Promise<string[]> {
  const model = openDocs().find((d) => d.doc === path)?.model
  if (model) return model.getValue(LF).split('\n')
  const content = await window.meicode.fs.read(path).catch(() => null)
  return content?.kind === 'text' ? content.text.split('\n') : []
}

async function findReferences(ed: editor.ICodeEditor): Promise<void> {
  const [model, position] = [ed.getModel(), ed.getPosition()]
  const doc = model && docFor(model.uri)
  if (!doc || !position) return
  const params = (uri: string) => ({
    textDocument: { uri }, position: { line: position.lineNumber - 1, character: position.column - 1 }, context: { includeDeclaration: true }
  })
  const answers = await Promise.all(
    clientsFor(doc).filter((c) => c.capabilities!.referencesProvider).map((c) => c.request<Location[]>('textDocument/references', params(c.uri(doc))))
  )
  const found = new Map<string, SearchMatch>()
  const files = new Map<string, Promise<string[]>>()
  let outside = 0
  for (const { uri, range } of answers.flatMap((a) => a ?? [])) {
    const path = toWorkspacePath(uri)
    if (!path) {
      outside++
      continue
    }
    if (!files.has(path)) files.set(path, linesOf(path))
    const { line, character } = range.start
    const preview = (await files.get(path)!)[line] ?? ''
    found.set(`${path}:${line}:${character}`, { path, line: line + 1, column: character + 1, preview: preview.slice(0, 250) })
  }
  if (found.size === 0 && outside === 0) return void toast('No references found.')
  const word = model.getWordAtPosition(position)?.word ?? ''
  const matches = [...found.values()].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column)
  showMatches(`${matches.length} reference${matches.length === 1 ? '' : 's'} to ${word}${outside ? `, and ${outside} outside the opened folder` : ''}`, matches)
}

/** Once, when Monaco is there. */
function extendMonaco(): void {
  registerLspCommands()
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, target) {
      const path = docFor(resource) ?? toWorkspacePath(resource.toString())
      if (!path) toast('This is outside the opened folder.')
      else {
        const at = target && ('startLineNumber' in target ? { line: target.startLineNumber, column: target.startColumn } : { line: target.lineNumber, column: target.column })
        open({ kind: 'file', path }, at)
      }
      return true
    }
  })
  monaco.editor.addEditorAction({
    id: 'meicode.references',
    label: 'Find All References',
    keybindings: [KeyMod.Shift | KeyCode.F12],
    contextMenuGroupId: 'navigation',
    run: (ed) => findReferences(ed).catch((e: unknown) => void toast('Could not find the references', { description: errorText(e) }))
  })
}

let extended = false

export function connectLsp(): () => void {
  setLspHooks({ applyEdit: (edit) => applyWorkspaceEdit(edit, versionsFor()), register: registerFor })
  if (!extended) void setupMonaco().then(extendMonaco)
  extended = true
  return connectLanguages()
}
