import { ownLanguage } from '../../shared/manifest'
import { pathFrom } from './theme'

type Names = Map<string, string>
/** Every name leads to a picture's path in the extension. */
export interface IconTheme {
  file?: string
  folder?: string
  folderExpanded?: string
  rootFolder?: string
  rootFolderExpanded?: string
  fileNames: Names
  fileExtensions: Names
  languageIds: Names
  folderNames: Names
  folderNamesExpanded: Names
}

type Json = Record<string, unknown>
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})

/** `file`: the theme's own path. Font icons count as missing. */
export function readIconTheme(json: unknown, file: string, light: boolean): IconTheme {
  const dark = object(json)
  const own = light ? object(dark['light']) : {}
  const paths: Names = new Map()
  for (const [id, definition] of Object.entries(object(dark['iconDefinitions']))) {
    const { iconPath } = object(definition)
    const path = typeof iconPath === 'string' ? pathFrom(file, iconPath) : null
    if (path && /\.(svg|png|jpe?g|gif|webp)$/i.test(path)) paths.set(id, path)
  }
  const one = (key: string) => paths.get((own[key] ?? dark[key]) as string)
  const names = (key: string, rename = (name: string) => name): Names =>
    new Map(
      [...Object.entries(object(dark[key])), ...Object.entries(object(own[key]))].flatMap(([name, id]) => {
        const path = paths.get(id as string)
        return path ? [[rename(name).toLowerCase(), path]] : []
      })
    )
  return {
    file: one('file'),
    folder: one('folder'),
    folderExpanded: one('folderExpanded'),
    rootFolder: one('rootFolder'),
    rootFolderExpanded: one('rootFolderExpanded'),
    fileNames: names('fileNames'),
    fileExtensions: names('fileExtensions'),
    languageIds: names('languageIds', ownLanguage),
    folderNames: names('folderNames'),
    folderNamesExpanded: names('folderNamesExpanded')
  }
}

/** A picture's path in the extension; null if the theme has none for it. */
export function iconFor(t: IconTheme, name: string, kind: 'file' | 'folder' | 'root', open: boolean, language: string): string | null {
  const lower = name.toLowerCase()
  if (kind === 'root') {
    const root = (open ? t.rootFolderExpanded : undefined) ?? t.rootFolder
    if (root) return root
  }
  if (kind !== 'file') {
    const named = (open ? t.folderNamesExpanded.get(lower) : undefined) ?? t.folderNames.get(lower)
    return named ?? (open ? t.folderExpanded : undefined) ?? t.folder ?? null
  }
  const exact = t.fileNames.get(lower)
  if (exact) return exact
  // Longest extension first: 'd.ts' before 'ts'.
  for (let dot = lower.indexOf('.'); dot >= 0; dot = lower.indexOf('.', dot + 1)) {
    const icon = t.fileExtensions.get(lower.slice(dot + 1))
    if (icon) return icon
  }
  return t.languageIds.get(language) ?? t.file ?? null
}
