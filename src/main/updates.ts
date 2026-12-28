import { app, net } from 'electron'
import type { UpdateInfo } from '../shared/api'
import { REPO } from '../shared/repo'

/** Whether version `a` comes after `b`; both may start with a v. A finished version comes after its betas. */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string) => (v.replace(/^v/i, '').match(/^\d+(?:\.\d+)*/)?.[0] ?? '0').split('.').map(Number)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  // shortcut: two betas of one version count as equal, compare their numbers once betas are looked up too.
  return b.includes('-') && !a.includes('-')
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const current = app.getVersion()
  const response = await net.fetch(`${REPO.replace('github.com', 'api.github.com/repos')}/releases/latest`, {
    signal: AbortSignal.timeout(15_000)
  })
  const url = `${REPO}/releases`
  if (response.status === 404) return { current, latest: null, newer: false, url }
  if (!response.ok) throw new Error(`GitHub answered with ${response.status}.`)
  const { tag_name: latest } = (await response.json()) as { tag_name?: unknown }
  if (typeof latest !== 'string') throw new Error('GitHub sent something unexpected.')
  return { current, latest, newer: isNewer(latest, current), url: `${url}/tag/${encodeURIComponent(latest)}` }
}

let atStart: Promise<UpdateInfo> | undefined
/** One answer for every window. A failed check is forgotten, so the next window asks again. */
export const updatesAtStart = (): Promise<UpdateInfo> =>
  (atStart ??= checkForUpdates().catch((e: unknown) => {
    atStart = undefined
    throw e
  }))
