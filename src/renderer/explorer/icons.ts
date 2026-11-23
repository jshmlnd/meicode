// A VS Code icon theme file, the same format .vsix icon packs use (M6).
import theme from 'material-icon-theme/dist/material-icons.json'
import { languageForPath } from '../../shared/languages'

const map = (entries: Record<string, string>) => new Map(Object.entries(entries))
const fileNames = map(theme.fileNames)
const fileExtensions = map(theme.fileExtensions)
const languages = map(theme.languageIds)
const folders = map(theme.folderNames)
const openFolders = map(theme.folderNamesExpanded)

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
  return (language !== 'plaintext' && languages.get(language)) || theme.file
}

export function folderIcon(folderName: string, open: boolean): string {
  const icon = (open ? openFolders : folders).get(folderName.toLowerCase())
  return icon ?? (open ? theme.folderExpanded : theme.folder)
}
