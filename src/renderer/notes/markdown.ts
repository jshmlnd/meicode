/** The workspace file a link in `doc` points to, or null for anything else. */
export function linkedPath(doc: string, href: string): string | null {
  if (href.startsWith('#')) return null
  try {
    const base = new URL(doc.split('/').map(encodeURIComponent).join('/'), 'http://workspace/')
    const url = new URL(href, base)
    return url.origin === base.origin ? decodeURIComponent(url.pathname.slice(1)) || null : null
  } catch {
    return null
  }
}
