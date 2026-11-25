import { INITIAL } from '@shikijs/vscode-textmate'
import type { languages } from 'monaco-editor/editor/editor.api'
import { createHighlighterCore, type HighlighterCore, type LanguageRegistration, type RegexEngine } from 'shiki/core'
import type { Contributions } from '../../shared/manifest'
import { parseData } from './theme'

const MAX = 100
const MAX_MS = 500

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)
const object = (v: unknown): Json => (isObject(v) ? v : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, MAX) : [])

/** Null if it is no grammar. */
export function readGrammar(text: string, path: string, given: Contributions['grammars'][number]): LanguageRegistration | null {
  const { patterns, repository = {}, injections, injectionSelector } = object(parseData(text, path))
  if (!Array.isArray(patterns) || !isObject(repository)) return null
  if (injections !== undefined && !isObject(injections)) return null
  if (injectionSelector !== undefined && typeof injectionSelector !== 'string') return null
  return {
    name: given.language ?? given.scopeName,
    scopeName: given.scopeName,
    patterns,
    repository,
    ...(injections ? { injections } : {}),
    ...(injectionSelector ? { injectionSelector } : {}),
    ...(given.injectTo ? { injectTo: given.injectTo } : {})
  } as LanguageRegistration
}

/** Grammars from extensions, loaded beside the built-in ones. They stay until the window is reloaded. */
export class Grammars {
  private names = new Map<string, string>() // scope: name
  private owners = new Map<string, string>() // scope: extension

  constructor(
    private highlighter: HighlighterCore,
    private builtIn: ReadonlySet<string>, // scopes
    private engine: RegexEngine
  ) {}

  /** Null, or why it was not loaded. */
  async add(grammar: LanguageRegistration, owner: string): Promise<string | null> {
    const { scopeName } = grammar
    if (this.builtIn.has(scopeName)) return `${scopeName} is there already.`
    const other = this.owners.get(scopeName)
    if (other !== undefined) return other === owner ? null : `${scopeName} is there already.`
    const name = this.highlighter.getLoadedLanguages().includes(grammar.name) ? scopeName : grammar.name
    const own = { ...grammar, name }
    try {
      await this.rehearse(own)
      await this.highlighter.loadLanguage(own)
    } catch (e) {
      return `${scopeName} cannot be used. ${(e as Error).message}`
    }
    this.names.set(scopeName, name)
    this.owners.set(scopeName, owner)
    return null
  }

  /** What colors this language: an extension's grammar of one of these scopes, or a built-in one. */
  nameFor(language: string, scopes: string[]): string | null {
    const own = scopes.map((s) => this.names.get(s)).find((name) => name !== undefined)
    return own ?? (this.highlighter.getLoadedLanguages().includes(language) ? language : null)
  }

  /** In the real highlighter, a grammar that fails would make every later one fail. */
  private async rehearse(grammar: LanguageRegistration): Promise<void> {
    const targets = (grammar.injectTo ?? []).map((scopeName) => ({ name: scopeName, scopeName, patterns: [], repository: {} }) as never)
    const trial = await createHighlighterCore({ themes: [], langs: [...targets, structuredClone(grammar)], engine: this.engine })
    try {
      for (const name of [grammar.name, ...(grammar.injectTo ?? [])]) {
        // Rules are read when something could match them.
        trial.getLanguage(name).tokenizeLine2('a = "b" <c> { d(1) } // e', INITIAL, MAX_MS)
      }
    } finally {
      trial.dispose()
    }
  }
}

const text = (v: unknown): v is string => typeof v === 'string' && v !== ''
const pair = (v: unknown): v is [string, string] => Array.isArray(v) && v.length === 2 && v.every(text)

function closing(v: unknown): languages.IAutoClosingPairConditional[] {
  if (pair(v)) return [{ open: v[0], close: v[1] }]
  const { open, close, notIn } = object(v)
  if (!text(open) || !text(close)) return []
  return [{ open, close, ...(notIn === undefined ? {} : { notIn: list(notIn).filter(text) }) }]
}

/** Of a language-configuration file: comments, brackets and pairs. */
export function readRules(json: unknown): languages.LanguageConfiguration {
  const given = object(json)
  const { lineComment, blockComment } = object(given['comments'])
  const line = text(lineComment) ? lineComment : object(lineComment)['comment']
  const comments = { ...(text(line) ? { lineComment: line } : {}), ...(pair(blockComment) ? { blockComment } : {}) }
  const brackets = list(given['brackets']).filter(pair)
  const autoClosingPairs = list(given['autoClosingPairs']).flatMap(closing)
  const surroundingPairs = list(given['surroundingPairs']).flatMap(closing)
  return {
    ...(Object.keys(comments).length ? { comments } : {}),
    ...(brackets.length ? { brackets } : {}),
    ...(autoClosingPairs.length ? { autoClosingPairs } : {}),
    ...(surroundingPairs.length ? { surroundingPairs } : {})
  }
}
