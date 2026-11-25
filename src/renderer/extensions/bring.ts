import type { Installed } from '../../shared/api'
import { parseJsonc } from '../../shared/jsonc'
import { LANGUAGE_IDS } from '../../shared/languages'
import { errorText } from '../errors'
import { monaco } from '../monaco/setup'
import { addLanguage, grammarIn, recolor } from '../monaco/tokens'
import { type Grammars, readGrammar, readRules } from './languages'
import { readSnippets, type Snippet, typedOf } from './snippets'

type Say = (text: string) => void

const done = new Set<string>()
/** Runs once per version of an extension; what goes wrong is said and the rest goes on. */
async function once(m: Installed, what: string, say: Say, run: () => Promise<void>): Promise<void> {
  const key = `${m.id}@${m.version} ${what}`
  if (done.has(key)) return
  done.add(key)
  await run().catch((e: unknown) => say(`${m.name}: ${what}: ${errorText(e)}`))
}
const file = (m: Installed, path: string) => window.meicode.extensions.file(m.id, path)
const isOwn = (id: string) => LANGUAGE_IDS.includes(id)

export async function showGrammars(on: Installed[], grammars: Grammars, say: Say): Promise<void> {
  let inside = false
  for (const m of on) {
    for (const g of m.uses.grammars) {
      await once(m, `${g.path} ${g.scopeName}`, say, async () => {
        // Trying one out takes a while; the first file should not wait for all of them.
        await new Promise((go) => requestIdleCallback(go, { timeout: 1000 }))
        const grammar = readGrammar(await file(m, g.path), g.path, g)
        const problem = grammar ? await grammars.add(grammar, m.id) : 'It is not a grammar.'
        if (problem) throw new Error(problem)
        inside ||= !!g.injectTo
      })
    }
  }
  if (inside) recolor()
}

export async function showLanguages(on: Installed[], grammars: Grammars, say: Say): Promise<void> {
  const known = new Set(monaco.languages.getLanguages().map((l) => l.id))
  const all = on.flatMap((m) => m.uses.grammars)
  const named = [...on.flatMap((m) => m.uses.languages.map((l) => l.id)), ...all.flatMap((g) => g.language ?? [])]
  for (const id of new Set(named.filter((id) => !isOwn(id)))) {
    if (!known.has(id)) monaco.languages.register({ id })
    const name = grammars.nameFor(id, all.filter((g) => g.language === id).map((g) => g.scopeName))
    if (name && name !== grammarIn(id)) addLanguage(id, name)
  }
  for (const m of on) {
    for (const { id, configuration } of m.uses.languages) {
      if (!configuration || isOwn(id)) continue
      await once(m, `${configuration} ${id}`, say, async () => {
        monaco.languages.setLanguageConfiguration(id, readRules(parseJsonc(await file(m, configuration))))
      })
    }
  }
}

const files = new Map<string, Snippet[]>()
let byLanguage = new Map<string, Snippet[]>()
const provided = new Set<string>()

export async function showSnippets(on: Installed[], say: Say): Promise<void> {
  const next = new Map<string, Snippet[]>()
  for (const m of on) {
    for (const { language, path } of m.uses.snippets) {
      const key = `${m.id}@${m.version}/${path}`
      await once(m, path, say, async () => void files.set(key, readSnippets(parseJsonc(await file(m, path)))))
      next.set(language, [...(next.get(language) ?? []), ...(files.get(key) ?? [])])
    }
  }
  byLanguage = next
  for (const language of next.keys()) {
    if (provided.has(language)) continue
    provided.add(language)
    monaco.languages.registerCompletionItemProvider(language, {
      provideCompletionItems(model, { lineNumber, column }) {
        const before = model.getValueInRange({ startLineNumber: lineNumber, startColumn: 1, endLineNumber: lineNumber, endColumn: column })
        const word = model.getWordUntilPosition({ lineNumber, column })
        const suggestions = (byLanguage.get(language) ?? []).map(({ prefix, body, description }) => ({
          label: { label: prefix, description },
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: body,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          documentation: body,
          range: {
            startLineNumber: lineNumber,
            startColumn: column - Math.max(typedOf(prefix, before), column - word.startColumn),
            endLineNumber: lineNumber,
            endColumn: column
          }
        }))
        return { suggestions }
      }
    })
  }
}
