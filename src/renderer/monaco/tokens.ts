import * as monaco from 'monaco-editor/editor/editor.api'
import { INITIAL, type StateStack } from '@shikijs/vscode-textmate'
import type { HighlighterCore } from 'shiki/core'

const MAX_LINE = 20_000
const MAX_MS = 500

let highlighter: HighlighterCore

class State implements monaco.languages.IState {
  constructor(readonly stack: StateStack) {}
  clone(): State {
    return new State(this.stack)
  }
  equals(other: unknown): boolean {
    return other instanceof State && this.stack.equals(other.stack)
  }
}

/** Colors this language by the highlighter's grammar, and keeps doing so when themes and grammars change. */
export function addLanguage(id: string): void {
  if (!monaco.languages.getLanguages().some((l) => l.id === id)) monaco.languages.register({ id })
  const own = monaco.languages.getEncodedLanguageId(id)
  monaco.languages.setTokensProvider(id, {
    getInitialState: () => new State(INITIAL),
    tokenizeEncoded(line, state) {
      if (line.length >= MAX_LINE) return { tokens: new Uint32Array([0, own]), endState: state }
      const { tokens, ruleStack } = highlighter.getLanguage(id).tokenizeLine2(line, (state as State).stack, MAX_MS)
      // Shiki numbers languages its own way; brackets and comments go by Monaco's number.
      for (let i = 1; i < tokens.length; i += 2) tokens[i] = ((tokens[i]! & ~0xff) | own) >>> 0
      return { tokens, endState: new State(ruleStack) }
    }
  })
}

export function connectTokens(of: HighlighterCore, ids: readonly string[]): void {
  highlighter = of
  ids.forEach(addLanguage)
}

export function useTheme(name: string): void {
  const { colorMap } = highlighter.setTheme(name)
  monaco.editor.setTheme(name)
  monaco.languages.setColorMap(colorMap)
}
