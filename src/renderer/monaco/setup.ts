import * as monaco from 'monaco-editor/editor/editor.api'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import 'monaco-editor/features/register.all'
// Bracket, comment and indentation rules per language; Shiki replaces their tokenizers below.
import 'monaco-editor/languages/definitions/register.all'
import { shikiToMonaco } from '@shikijs/monaco'
import { createHighlighterCore, type LanguageInput } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { LANGUAGE_IDS } from '../../shared/languages'

const GRAMMARS: Record<string, LanguageInput> = {
  javascript: () => import('@shikijs/langs/javascript'),
  jsx: () => import('@shikijs/langs/jsx'),
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  php: () => import('@shikijs/langs/php'),
  ruby: () => import('@shikijs/langs/ruby'),
  python: () => import('@shikijs/langs/python'),
  java: () => import('@shikijs/langs/java'),
  csharp: () => import('@shikijs/langs/csharp'),
  go: () => import('@shikijs/langs/go'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  rust: () => import('@shikijs/langs/rust'),
  swift: () => import('@shikijs/langs/swift'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  dart: () => import('@shikijs/langs/dart'),
  sql: () => import('@shikijs/langs/sql'),
  r: () => import('@shikijs/langs/r'),
  julia: () => import('@shikijs/langs/julia'),
  html: () => import('@shikijs/langs/html'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  markdown: () => import('@shikijs/langs/markdown'),
  css: () => import('@shikijs/langs/css'),
  lua: () => import('@shikijs/langs/lua'),
  shellscript: () => import('@shikijs/langs/shellscript')
}

const PAIRS: monaco.languages.CharacterPair[] = [['{', '}'], ['[', ']'], ['(', ')']]
const basics = (comments: monaco.languages.CommentRule): monaco.languages.LanguageConfiguration => ({
  comments,
  brackets: PAIRS,
  autoClosingPairs: [...PAIRS, ['"', '"'], ["'", "'"], ['`', '`']].map(([open, close]) => ({
    open: open!,
    close: close!,
    notIn: ['string', 'comment']
  }))
})
const SLASHES = basics({ lineComment: '//', blockComment: ['/*', '*/'] })
/** Ids Monaco has no rules for, because it knows these languages under other names or not at all. */
const MISSING_RULES: Record<string, monaco.languages.LanguageConfiguration> = {
  jsx: SLASHES,
  tsx: SLASHES,
  json: SLASHES,
  jsonc: SLASHES,
  shellscript: basics({ lineComment: '#' })
}

async function setup(): Promise<typeof monaco> {
  self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
  const highlighter = await createHighlighterCore({
    themes: [import('@shikijs/themes/dark-plus')],
    langs: LANGUAGE_IDS.map((id) => GRAMMARS[id]!),
    // shortcut: JS regex engine; switch to oniguruma WASM in M6 if a .vsix grammar needs it
    engine: createJavaScriptRegexEngine({ forgiving: true })
  })
  for (const id of LANGUAGE_IDS) monaco.languages.register({ id })
  for (const [id, rules] of Object.entries(MISSING_RULES)) monaco.languages.setLanguageConfiguration(id, rules)
  shikiToMonaco(highlighter, monaco)
  monaco.editor.setTheme('dark-plus')
  return monaco
}

let ready: Promise<typeof monaco> | undefined
export const setupMonaco = (): Promise<typeof monaco> => (ready ??= setup())
export { monaco }
