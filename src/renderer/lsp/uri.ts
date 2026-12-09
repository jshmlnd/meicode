const encode = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/** The address of a workspace file, as servers use it. */
export function toUri(root: string, path: string): string {
  const full = [root.replaceAll('\\', '/').replace(/\/+$/, ''), ...(path ? [path] : [])].join('/')
  // A container's folder: a posix path.
  if (root.startsWith('/')) return `file://${encode(full)}`
  // \\server\share, or a drive, whose colon stays as it is.
  return full.startsWith('//') ? `file:${encode(full)}` : `file:///${encode(full).replace(/^([a-z])%3A/i, '$1:')}`
}

/** The workspace path of an address, or null outside the folder. Servers write one address in many ways. */
export function toPath(root: string, uri: string): string | null {
  const match = /^file:\/\/([^/]*)\/(.*)$/i.exec(uri)
  if (!match) return null
  let path: string
  try {
    path = match[2]!.split('/').map(decodeURIComponent).join('/')
  } catch {
    return null
  }
  const posix = root.startsWith('/')
  const full = match[1] ? `//${match[1]}/${path}` : posix ? `/${path}` : path
  const base = root.replaceAll('\\', '/').replace(/\/+$/, '')
  const same = (a: string, b: string) => (posix ? a === b : a.toLowerCase() === b.toLowerCase())
  if (/[\\\0]|(^|\/)\.\.(\/|$)/.test(full)) return null
  const trimmed = full.replace(/\/+$/, '')
  if (same(trimmed, base)) return ''
  return same(full.slice(0, base.length + 1), base + '/') ? full.slice(base.length + 1) : null
}
