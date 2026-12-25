import * as monaco from 'monaco-editor/editor/editor.api'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import 'monaco-editor/features/register.all'
// Bracket, comment and indentation rules per language; Shiki replaces their tokenizers below.
import 'monaco-editor/languages/definitions/register.all'
import { shikiToMonaco } from '@shikijs/monaco'
import darkPlus from '@shikijs/themes/dark-plus'
import { createHighlighterCore, type HighlighterCore, type LanguageInput, type LanguageRegistration, type ThemeRegistrationRaw } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { registerCompletions } from '../agent/completions'
import { cssColor } from '../cssColor'
import { LANGUAGE_IDS } from '../../shared/languages'
import type { ColorTheme, ExtensionSnippet } from '../extensions/parse'
import { registerSnippets } from './snippets'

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

const THEME = 'meicode-dark'
/** dark-plus with meicode's background, and its accent in place of VS Code blue. */
const overrides = (accent: string, background: string) => ({
  'editor.background': background,
  focusBorder: accent,
  'editorCursor.foreground': accent,
  'button.background': accent,
  'button.foreground': background,
  'inputOption.activeBorder': accent,
  'progressBar.background': accent,
  'list.activeSelectionBackground': '#52233b',
  'list.focusBackground': '#52233b',
  'editorSuggestWidget.selectedBackground': '#52233b',
  'menu.selectionBackground': '#52233b',
  'textLink.foreground': '#f472b6'
})

/** What extensions add to the editor. */
export interface Highlighting {
  key: string
  theme: ColorTheme | undefined
  grammars: Record<string, unknown>[]
  rules: (readonly [language: string, rules: monaco.languages.LanguageConfiguration])[]
  languages: string[]
  snippets: ExtensionSnippet[]
}
let extra: Highlighting = { key: '[[],null]', theme: undefined, grammars: [], rules: [], languages: [], snippets: [] }
const EXTENSION_THEME = 'extension'
let highlighter: HighlighterCore | undefined
let extraRules: monaco.IDisposable[] = []
// shikiToMonaco wraps these each time.
const { setTheme, create } = monaco.editor

/** Colors every language with what is installed now. The function that comes back lets go of the last highlighter. */
async function highlight(): Promise<() => void> {
  const { theme, grammars, rules, languages } = extra
  const [injections, own] = [true, false].map((injects) => (grammars as unknown as LanguageRegistration[]).filter((g) => !!g.injectTo === injects)) as [LanguageRegistration[], LanguageRegistration[]]
  const next = await createHighlighterCore({
    themes: [{ ...darkPlus, name: THEME, colors: { ...darkPlus.colors, ...overrides(cssColor('--accent'), cssColor('--bg')) } }],
    // First, so that the languages they add to know them.
    langs: injections,
    // shortcut: it skips the few patterns it cannot translate; switch to oniguruma WASM if an extension's language looks wrong
    engine: createJavaScriptRegexEngine({ forgiving: true })
  })
  await next.loadLanguage(...LANGUAGE_IDS.map((id) => GRAMMARS[id]!))
  const known = next.getLoadedLanguages()
  const fresh = own.filter((g) => !known.includes(g.name))
  // Together, because they may contain each other; one by one if something is wrong with one.
  await next.loadLanguage(...fresh).catch(async () => {
    for (const g of fresh) await next.loadLanguage(g).catch((e: unknown) => console.warn(`No colors for ${g.name}`, e))
  })
  if (theme) await next.loadTheme({ ...theme, name: EXTENSION_THEME } as ThemeRegistrationRaw)

  for (const id of languages) monaco.languages.register({ id })
  extraRules.forEach((r) => r.dispose())
  extraRules = rules.map(([id, r]) => monaco.languages.setLanguageConfiguration(id, r))
  Object.assign(monaco.editor, { setTheme, create })
  shikiToMonaco(next, monaco)
  monaco.editor.setTheme(theme ? EXTENSION_THEME : THEME)
  const last = highlighter
  highlighter = next
  return () => last?.dispose()
}

async function setup(): Promise<typeof monaco> {
  self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
  for (const id of LANGUAGE_IDS) monaco.languages.register({ id })
  for (const [id, rules] of Object.entries(MISSING_RULES)) monaco.languages.setLanguageConfiguration(id, rules)
  await highlight()
  registerCompletions(monaco.languages)
  registerSnippets(monaco.languages, () => extra.snippets)
  return monaco
}

let ready: Promise<typeof monaco> | undefined
export const setupMonaco = (): Promise<typeof monaco> => (ready ??= setup())

/** Call the function that comes back once no document uses a language that is gone. */
export async function setHighlighting(next: Highlighting): Promise<() => void> {
  if (next.key === extra.key) return () => {}
  extra = next
  // Not needed before the first file; setup uses it then.
  if (!ready) return () => {}
  await ready
  return highlight()
}
export { monaco }
