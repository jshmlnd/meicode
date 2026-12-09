import { create } from 'zustand'

export interface Breakpoint {
  path: string
  line: number
  condition?: string
  hitCondition?: string
  logMessage?: string
  enabled: boolean
  /** What the adapter said, while debugging. */
  verified?: boolean
  message?: string
}

interface State {
  root: string | null
  list: Breakpoint[]
  /** Exception filters the user switched, by their id. */
  exceptions: Record<string, boolean>
}

export const useBreakpoints = create<State>()(() => ({ root: null, list: [], exceptions: {} }))

const key = (root: string) => `meicode.breakpoints:${root.toLowerCase()}`

export function loadBreakpoints(root: string): void {
  let saved: { list?: Breakpoint[]; exceptions?: Record<string, boolean> } = {}
  try {
    saved = JSON.parse(localStorage.getItem(key(root)) ?? '{}') as typeof saved
  } catch {
    // Start with none.
  }
  const list = (Array.isArray(saved?.list) ? saved.list : []).filter((b) => typeof b?.path === 'string' && Number.isInteger(b.line))
  useBreakpoints.setState({ root, list, exceptions: saved?.exceptions ?? {} })
}

useBreakpoints.subscribe(({ root, list, exceptions }) => {
  if (!root) return
  const kept = list.map(({ verified: _, message: __, ...b }) => b)
  localStorage.setItem(key(root), JSON.stringify({ list: kept, exceptions }))
})

const set = (list: Breakpoint[]) => useBreakpoints.setState({ list })
const same = (a: Breakpoint, path: string, line: number) => a.line === line && a.path.toLowerCase() === path.toLowerCase()

export const breakpointsFor = (path: string): Breakpoint[] =>
  useBreakpoints.getState().list.filter((b) => b.path.toLowerCase() === path.toLowerCase())

export function toggle(path: string, line: number): void {
  const { list } = useBreakpoints.getState()
  const without = list.filter((b) => !same(b, path, line))
  set(without.length < list.length ? without : [...list, { path, line, enabled: true }])
}

export function change(breakpoint: Breakpoint, patch: Partial<Breakpoint>): void {
  set(useBreakpoints.getState().list.map((b) => (same(b, breakpoint.path, breakpoint.line) ? { ...b, ...patch } : b)))
}

export const remove = (breakpoint: Breakpoint): void =>
  set(useBreakpoints.getState().list.filter((b) => !same(b, breakpoint.path, breakpoint.line)))

export const removeAll = (): void => set([])

export function renameBreakpoints(from: string, to: string): void {
  const moved = (path: string) =>
    path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path
  set(useBreakpoints.getState().list.map((b) => ({ ...b, path: moved(b.path) })))
}
