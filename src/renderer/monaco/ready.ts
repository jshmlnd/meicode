import type { Grammars } from '../extensions/languages'
import type { Theme } from '../extensions/theme'

/** Monaco loads with the first editor; what extensions bring waits here for it. */
export const { promise: grammarsReady, resolve: setGrammars } = Promise.withResolvers<Grammars>()

let wanted: Theme | null = null
let use: ((theme: Theme | null) => Promise<void>) | undefined

export async function setEditorTheme(theme: Theme | null): Promise<void> {
  await use?.(theme)
  wanted = theme
}

export async function connectEditorTheme(apply: typeof use & {}): Promise<void> {
  // A theme Monaco cannot show must not keep the editor from opening.
  await apply(wanted).catch(() => apply(null))
  use = apply
}
