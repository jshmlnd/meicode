import type { languages } from 'monaco-editor/editor/editor.api'
import type { ExtensionSnippet } from '../extensions/parse'
import { useStore } from '../store'

/** Offers the user's snippets from settings.json, and those of extensions, while typing. */
export function registerSnippets(api: typeof languages, fromExtensions: () => ExtensionSnippet[]): void {
  api.registerCompletionItemProvider('*', {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position)
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn }
      const own = Object.entries(useStore.getState().settings?.snippets ?? {}).map(([name, s]) => ({ name, prefix: s.prefix, body: s.body, languages: s.language ? [s.language] : [] }))
      return {
        suggestions: [...own, ...fromExtensions()]
          .filter((s) => s.prefix && (s.languages.length === 0 || s.languages.includes(model.getLanguageId())))
          .map((s) => ({
            label: s.prefix,
            detail: s.name,
            documentation: s.body,
            kind: api.CompletionItemKind.Snippet,
            insertText: s.body,
            insertTextRules: api.CompletionItemInsertTextRule.InsertAsSnippet,
            range
          }))
      }
    }
  })
}
