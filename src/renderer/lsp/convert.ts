import type { editor, IRange, languages } from 'monaco-editor/editor/editor.api'
import type {
  CompletionItem, CompletionList, Diagnostic, Hover, MarkedString, MarkupContent, Range, SignatureHelp
} from 'vscode-languageserver-protocol'

export const toRange = ({ start, end }: Range): IRange => ({
  startLineNumber: start.line + 1, startColumn: start.character + 1, endLineNumber: end.line + 1, endColumn: end.character + 1
})

export const fromRange = (r: IRange): Range => ({
  start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 }
})

/** From LSP's error, warning, information, hint. */
const SEVERITY = [8, 8, 4, 2, 1]

export const toMarker = (d: Diagnostic): editor.IMarkerData => ({
  ...toRange(d.range),
  message: typeof d.message === 'string' ? d.message : d.message.value,
  severity: SEVERITY[d.severity ?? 1] ?? 8,
  source: d.source,
  code: d.code === undefined ? undefined : String(d.code),
  // Unnecessary and deprecated have the same numbers.
  tags: d.tags
})

type Markdown = { value: string; isTrusted: false; supportHtml: false }
const markdown = (value: string): Markdown => ({ value, isTrusted: false, supportHtml: false })
const escape = (text: string) => text.replace(/[\\`*_{}[\]()#+\-.!<>|~]/g, '\\$&').replaceAll('\n', '\n\n')

export function toDocumentation(text: string | MarkupContent): Markdown {
  if (typeof text === 'string') return markdown(text)
  return markdown(text.kind === 'markdown' ? text.value : escape(text.value))
}

const marked = (c: MarkedString): string => (typeof c === 'string' ? c : `\`\`\`${c.language}\n${c.value}\n\`\`\``)

export function toHover(hover: Hover | null): languages.Hover | null {
  if (!hover) return null
  const { contents, range } = hover
  const all = Array.isArray(contents) ? contents.map((c) => markdown(marked(c))) : 'kind' in Object(contents) ? [toDocumentation(contents as MarkupContent)] : [markdown(marked(contents as MarkedString))]
  const shown = all.filter((c) => c.value.trim())
  return shown.length > 0 ? { contents: shown, ...(range && { range: toRange(range) }) } : null
}

export function toSignatureHelp(help: SignatureHelp | null): languages.SignatureHelp | null {
  if (!help || help.signatures.length === 0) return null
  return {
    activeSignature: help.activeSignature ?? 0,
    activeParameter: help.activeParameter ?? 0,
    signatures: help.signatures.map((s) => ({
      label: s.label,
      documentation: s.documentation ? toDocumentation(s.documentation) : undefined,
      parameters: (s.parameters ?? []).map((p) => ({
        label: p.label, documentation: p.documentation ? toDocumentation(p.documentation) : undefined
      })),
      activeParameter: s.activeParameter ?? undefined
    }))
  }
}

/** Monaco's number for each of LSP's, which start at 1; 18 is Text. */
const KINDS = [18, 18, 0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 13, 15, 17, 28, 19, 20, 21, 23, 16, 14, 6, 10, 11, 24]
const AS_SNIPPET = 4

type EditRange = Range | { insert: Range; replace: Range }
const toEditRange = (r: EditRange) => ('insert' in r ? { insert: toRange(r.insert), replace: toRange(r.replace) } : toRange(r))

/** `word` is replaced when the server does not say what is. */
export function toCompletion(item: CompletionItem, list: CompletionList, word: IRange): languages.CompletionItem {
  const defaults = list.itemDefaults ?? {}
  const edit = item.textEdit
  const range = edit ? ('range' in edit ? edit.range : edit) : defaults.editRange
  const insertText = edit?.newText ?? (range ? item.textEditText : undefined) ?? item.insertText ?? item.label
  const { labelDetails: more } = item
  const result: languages.CompletionItem = {
    label: more ? { label: item.label, detail: more.detail, description: more.description } : item.label,
    kind: KINDS[item.kind ?? 1] ?? 18,
    insertText,
    range: range ? toEditRange(range) : word
  }
  if ((item.insertTextFormat ?? defaults.insertTextFormat) === 2) result.insertTextRules = AS_SNIPPET
  if (item.detail) result.detail = item.detail
  if (item.documentation) result.documentation = toDocumentation(item.documentation)
  if (item.sortText !== undefined) result.sortText = item.sortText
  if (item.filterText !== undefined) result.filterText = item.filterText
  if (item.preselect) result.preselect = true
  if (item.tags?.includes(1) || item.deprecated) result.tags = [1]
  const commit = item.commitCharacters ?? defaults.commitCharacters
  if (commit) result.commitCharacters = commit
  if (item.additionalTextEdits) result.additionalTextEdits = item.additionalTextEdits.map((e) => ({ range: toRange(e.range), text: e.newText }))
  return result
}
