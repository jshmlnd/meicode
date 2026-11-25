import * as monaco from 'monaco-editor/editor/editor.api'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import 'monaco-editor/features/register.all'
// Bracket, comment and indentation rules per language; Shiki replaces their tokenizers below.
import 'monaco-editor/languages/definitions/register.all'
import darkPlus from '@shikijs/themes/dark-plus'
import { createHighlighterCore, type LanguageRegistration } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { registerCompletions } from '../agent/completions'
import { Grammars } from '../extensions/languages'
import { OWN, type Theme } from '../extensions/theme'
import { LANGUAGE_IDS } from '../../shared/languages'
import { connectEditorTheme, setGrammars } from './ready'
import { connectTokens, useTheme } from './tokens'

const GRAMMARS: Record<string, () => Promise<{ default: LanguageRegistration[] }>> = {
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
  'list.activeSelectionBackground': '#631f44',
  'list.focusBackground': '#631f44',
  'editorSuggestWidget.selectedBackground': '#631f44',
  'menu.selectionBackground': '#631f44',
  'textLink.foreground': '#ff6cb3'
})

async function setup(): Promise<typeof monaco> {
  self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
  const langs = (await Promise.all(LANGUAGE_IDS.map((id) => GRAMMARS[id]!()))).flatMap((m) => m.default)
  // It skips patterns it cannot translate. The WASM engine would need looser content rules.
  const engine = createJavaScriptRegexEngine({ forgiving: true })
  const highlighter = await createHighlighterCore({
    themes: [{ ...darkPlus, name: THEME, colors: { ...darkPlus.colors, ...overrides(OWN['--accent']!, OWN['--bg']!) } }],
    langs,
    engine
  })
  connectTokens(highlighter, LANGUAGE_IDS)
  for (const [id, rules] of Object.entries(MISSING_RULES)) monaco.languages.setLanguageConfiguration(id, rules)
  let count = 0
  await connectEditorTheme(async (theme: Theme | null) => {
    const name = theme ? `extension-${++count}` : THEME
    if (theme) await highlighter.loadTheme({ name, type: theme.type, colors: theme.colors, tokenColors: theme.tokenColors })
    monaco.editor.defineTheme(name, { base: theme?.base ?? 'vs-dark', inherit: false, rules: [], colors: theme?.colors ?? highlighter.getTheme(THEME).colors ?? {} })
    useTheme(name)
  })
  registerCompletions(monaco.languages)
  setGrammars(new Grammars(highlighter, new Set(langs.map((l) => l.scopeName)), engine))
  return monaco
}

let ready: Promise<typeof monaco> | undefined
export const setupMonaco = (): Promise<typeof monaco> => (ready ??= setup())
export { monaco }
