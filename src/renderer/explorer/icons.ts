import drawings from '@iconify-json/catppuccin/icons.json'
import { languageForPath } from '../../shared/languages'
// From catppuccin/vscode-icons v1.26.0, MIT, © 2023 Catppuccin, © 2023 thang-nm.
import theme from './catppuccin.json'

const map = (entries: Record<string, string>) => new Map(Object.entries(entries))
const fileNames = map(theme.fileNames)
const fileExtensions = map(theme.fileExtensions)
const languages = map(theme.languageIds)
const folders = map(theme.folderNames)
const bodies = new Map(Object.entries(drawings.icons as Record<string, { body: string; width?: number; height?: number }>))
const aliases = new Map(Object.entries(drawings.aliases as Record<string, { parent: string }>))

export function fileIcon(fileName: string): string {
  const name = fileName.toLowerCase()
  const exact = fileNames.get(name)
  if (exact) return exact
  // Longest extension first: 'd.ts' before 'ts'.
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const icon = fileExtensions.get(name.slice(dot + 1))
    if (icon) return icon
  }
  const language = languageForPath(name)
  return (language !== 'plaintext' && languages.get(language)) || 'file'
}

export function folderIcon(folderName: string, open: boolean): string {
  const kind = folders.get(folderName.toLowerCase())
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
  let url = urls.get(name)
  if (url === undefined) {
    const icon = bodies.get(aliases.get(name)?.parent ?? name)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon?.width ?? 16} ${icon?.height ?? 16}">${icon?.body}</svg>`
    url = icon ? `data:image/svg+xml,${encodeURIComponent(svg)}` : ''
    urls.set(name, url)
  }
  return url
}
