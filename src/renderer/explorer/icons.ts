import drawings from '@iconify-json/catppuccin/icons.json'
import { languageForPath } from '../../shared/languages'
import { iconFor, type IconTheme } from '../extensions/iconTheme'
import { useStore } from '../store'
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

const BLANK = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'
/** The extension's icon theme in use. Pictures: their URLs; null for one that cannot be read. */
let chosen: { extension: string; theme: IconTheme; pictures: Map<string, string | null> } | null = null
let redraw: number | undefined

export function setIconTheme(extension: string, theme: IconTheme | null): void {
  chosen = theme && { extension, theme, pictures: new Map() }
  drawSoon()
}

/** Pictures come one by one; the tree is drawn once for all of a frame. */
function drawSoon(): void {
  redraw ??= requestAnimationFrame(() => {
    redraw = undefined
    useStore.setState((s) => ({ icons: s.icons + 1 }))
  })
}

function themed(name: string, kind: 'file' | 'folder', open: boolean): string | null {
  if (!chosen) return null
  const { extension, theme, pictures } = chosen
  const path = iconFor(theme, name, kind, open, languageForPath(name))
  if (!path) return null
  const known = pictures.get(path)
  if (known !== undefined) return known
  pictures.set(path, BLANK)
  void window.meicode.extensions
    .picture(extension, path)
    .catch(() => null)
    .then((url) => {
      pictures.set(path, url)
      drawSoon()
    })
  return BLANK
}

export const fileIconUrl = (name: string): string => themed(name, 'file', false) ?? iconUrl(fileIcon(name))
export const folderIconUrl = (name: string, open: boolean): string => themed(name, 'folder', open) ?? iconUrl(folderIcon(name, open))
