import drawings from '@iconify-json/catppuccin/icons.json'
import { languageForPath } from '../../shared/languages'
import type { IconTheme } from '../extensions/parse'
// From catppuccin/vscode-icons v1.26.0, MIT, © 2023 Catppuccin, © 2023 thang-nm.
import theme from './catppuccin.json'

const map = (entries: Record<string, string>) => new Map(Object.entries(entries))
const fileNames = map(theme.fileNames)
const fileExtensions = map(theme.fileExtensions)
const languages = map(theme.languageIds)
const folders = map(theme.folderNames)
const bodies = new Map(Object.entries(drawings.icons as Record<string, { body: string; width?: number; height?: number }>))
const aliases = new Map(Object.entries(drawings.aliases as Record<string, { parent: string }>))

/** From an extension, instead of the icons above. `urls` has the drawings by name. */
let custom: (IconTheme & { urls: Record<string, string | null> }) | null = null
export function setIconTheme(theme: typeof custom): void {
  custom = theme
}
const drawn = (name: string | undefined): string | undefined => (name && custom?.urls[name] ? name : undefined)

export function fileIcon(fileName: string): string {
  return (custom && drawn(find(fileName, custom) ?? custom.file)) ?? find(fileName, { fileNames, fileExtensions, languages }) ?? 'file'
}

function find(fileName: string, { fileNames, fileExtensions, languages }: Pick<IconTheme, 'fileNames' | 'fileExtensions' | 'languages'>): string | undefined {
  const name = fileName.toLowerCase()
  const exact = fileNames.get(name)
  if (exact) return exact
  // Longest extension first: 'd.ts' before 'ts'.
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const icon = fileExtensions.get(name.slice(dot + 1))
    if (icon) return icon
  }
  const language = languageForPath(name)
  return language === 'plaintext' ? undefined : languages.get(language)
}

export function folderIcon(folderName: string, open: boolean): string {
  const name = folderName.toLowerCase()
  const own = custom && drawn(open ? (custom.foldersOpen.get(name) ?? custom.folderOpen) : (custom.folders.get(name) ?? custom.folder))
  if (own) return own
  const kind = folders.get(name)
  return `folder${kind ? `-${kind}` : ''}${open ? '-open' : ''}`
}

export const allIcons = (): string[] => [
  ...new Set([
    'file', 'folder', 'folder-open',
    ...fileNames.values(), ...fileExtensions.values(), ...languages.values(),
    ...[...folders.values()].flatMap((kind) => [`folder-${kind}`, `folder-${kind}-open`])
  ])
]

const urls = new Map<string, string>()
export function iconUrl(name: string): string {
  const own = custom?.urls[name]
  if (own) return own
  let url = urls.get(name)
  if (url === undefined) {
    const icon = bodies.get(aliases.get(name)?.parent ?? name)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon?.width ?? 16} ${icon?.height ?? 16}">${icon?.body}</svg>`
    url = icon ? `data:image/svg+xml,${encodeURIComponent(svg)}` : ''
    urls.set(name, url)
  }
  return url
}
