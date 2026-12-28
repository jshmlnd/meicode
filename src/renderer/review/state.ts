import { toast } from '../ui/toast'
import { create } from 'zustand'
import type { ReviewScope } from '../../shared/api'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import type { Finding } from './findings'

// Apart from run.ts, so that commands can be registered without loading the AI SDK.

/** How MeiUI calls it. */
export const STATUS = { high: 'error', medium: 'warning', low: 'info' } as const

export interface ReviewState {
  findings: Finding[]
  notReviewed: { path: string; why: string }[]
  /** What was reviewed, as commits; without a head the files on disk. */
  base: string
  head: string | null
  branch: string | null
  running: boolean
  status: string | null
  notice: string | null
  error: string | null
  /** Findings whose line is another one now, or none. */
  gone: readonly string[]
}

export const NONE: ReviewState = {
  findings: [], notReviewed: [], base: '', head: null, branch: null, running: false, status: null, notice: null, error: null, gone: []
}
export const useReview = create<ReviewState>()(() => NONE)

export async function review(scope: ReviewScope): Promise<void> {
  useStore.getState().showSideView('scm')
  await (await import('./run')).startReview(scope)
}
export const stopReview = (): void => void import('./run').then((r) => r.stopReview())
export const clearReview = (): void => void import('./run').then((r) => r.clearReview())
export const dismiss = (id: string): void => useReview.setState((s) => ({ findings: s.findings.filter((f) => f.id !== id) }))

/** After a file or folder was renamed. */
export const renameFindings = (from: string, to: string): void =>
  useReview.setState((s) => ({
    findings: s.findings.map((f) =>
      f.path === from ? { ...f, path: to } : f.path.startsWith(`${from}/`) ? { ...f, path: to + f.path.slice(from.length) } : f
    )
  }))

export async function pickReview(): Promise<void> {
  try {
    const { branch, base, branches } = await window.meicode.review.choices()
    const compare = (branch: string, base: string) => () => void review({ kind: 'branch', branch, base })
    const against = (branch: string) =>
      pick(`Compare ${branch} with`, branches.filter((b) => b !== branch).map((b) => ({ label: b, run: compare(branch, b) })))
    pick('What should be reviewed?', [
      { label: 'Uncommitted changes', run: () => void review({ kind: 'working' }) },
      ...(branch && base ? [{ label: `${branch} compared with ${base}`, run: compare(branch, base) }] : []),
      ...branches.map((b) => ({ label: `${b} compared with…`, run: () => against(b) }))
    ])
  } catch (e) {
    toast('Could not start a review', { description: errorText(e) })
  }
}
