import { create } from 'zustand'
import type { Extension } from '../../shared/api'
import { LANGUAGE_IDS, setExtraLanguages } from '../../shared/languages'
import { refreshLanguages } from '../editor/models'
import { errorText } from '../errors'
import { setIconTheme } from '../explorer/icons'
import { type Highlighting, setHighlighting } from '../monaco/setup'
import { useStore } from '../store'
import { toast } from '../ui/toast'
import { drawingsOf, languageId, readGrammar, readIcons, readRules, readSnippets, readTheme } from './parse'

/** `icons` goes up when the file icons changed. */
export const useExtensions = create<{ list: Extension[]; icons: number }>()(() => ({ list: [], icons: 0 }))

/** How settings.json names a theme. */
export const themeKey = (e: Extension, label: string): string => `${e.id}/${label}`

async function load(): Promise<void> {
  const { extensions } = window.meicode
  const list = await extensions.list()
  const settings = useStore.getState().settings
  const attempt = async <T>(e: Extension, what: string, run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run()
    } catch (error) {
      toast(`Could not use ${what} of ${e.name}`, { description: errorText(error) })
      return undefined
    }
  }
  const find = <T extends { label: string }>(themes: (e: Extension) => T[], key: string | null | undefined) =>
    list.flatMap((e) => themes(e).map((theme) => ({ e, theme }))).find(({ e, theme }) => themeKey(e, theme.label) === key)
  const each = <T, R>(items: (e: Extension) => T[], what: string, run: (item: T, read: (path: string) => Promise<string>, e: Extension) => Promise<R>) =>
    Promise.all(list.flatMap((e) => items(e).map((item) => attempt(e, what, () => run(item, (path) => extensions.read(e.id, path), e)))))
  const present = <T>(items: (T | undefined)[]) => items.filter((x): x is NonNullable<typeof x> => x !== undefined)

  const color = find((e) => e.themes, settings?.['editor.colorTheme'])
  const icons = find((e) => e.iconThemes, settings?.['explorer.iconTheme'])
  const mine = (id: string | null) => id !== null && LANGUAGE_IDS.includes(languageId(id))
  const [theme, iconTheme, snippets, grammars, rules] = await Promise.all([
    color && attempt(color.e, 'the theme', () => readTheme(color.theme.path, (path) => extensions.read(color.e.id, path), color.theme.light)),
    icons && attempt(icons.e, 'the icons', async () => {
      const found = readIcons(icons.theme.path, await extensions.read(icons.e.id, icons.theme.path))
      return { found, urls: await extensions.images(icons.e.id, drawingsOf(found)) }
    }),
    each((e) => e.snippets, 'the snippets', async (s, read) => readSnippets(await read(s.path), s.language)),
    // shortcut: a language meicode knows keeps its own colors; let extensions replace them if someone asks
    each((e) => e.grammars.filter((g) => (g.language ? !mine(g.language) : g.injectTo.length > 0)), 'a language', async (g, read) => ({
      ...readGrammar(await read(g.path)),
      name: g.language ?? g.scopeName,
      scopeName: g.scopeName,
      ...(!g.language && { injectTo: g.injectTo })
    })),
    each((e) => e.languages.filter((l) => l.configuration && !mine(l.id)), 'a language', async (l, read) => [l.id, readRules(await read(l.configuration!))] as const)
  ])
  setIconTheme(iconTheme ? { ...iconTheme.found, urls: iconTheme.urls } : null)
  useExtensions.setState((s) => ({ list, icons: s.icons + 1 }))

  const languages = list.flatMap((e) => e.languages).map((l) => ({ ...l, id: languageId(l.id) }))
  setExtraLanguages(languages)
  const parts: Highlighting = {
    // What it was made from, to see whether anything changed.
    key: JSON.stringify([list.map((e) => [e.id, e.version]), theme && settings?.['editor.colorTheme']]),
    theme, snippets: present(snippets).flat(), grammars: present(grammars), rules: present(rules),
    languages: [...new Set(languages.map((l) => l.id))].filter((id) => !LANGUAGE_IDS.includes(id))
  }
  const done = await setHighlighting(parts)
  refreshLanguages()
  done()
}

let queue: Promise<void> = Promise.resolve()
/** Reads what is installed and puts it to use. */
export const refreshExtensions = (): Promise<void> =>
  (queue = queue.then(load).catch((e: unknown) => void toast('Could not load the extensions', { description: errorText(e) })))
