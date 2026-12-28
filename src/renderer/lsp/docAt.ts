import { openDocs } from '../editor/models'
import { toPath } from './uri'

/** The workspace file at an address, as the editor spells it, so one file never gets two names. Null outside the folder. */
export function docAt(root: string, uri: string): string | null {
  const path = toPath(root, uri)
  return path === null ? null : (openDocs().find((d) => d.doc.toLowerCase() === path.toLowerCase())?.doc ?? path)
}
