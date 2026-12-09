import { create } from 'zustand'

export interface Frame { id: number; name: string; line: number; column: number; path: string | null; source: string; subtle: boolean }
export interface Variable { name: string; value: string; ref: number; indexed?: number }
export interface Watch { expression: string; value: string; ref: number; error: boolean }
export interface Line { kind: 'in' | 'out' | 'err' | 'info'; text: string; ref?: number }
export interface Filter { filter: string; label: string; default: boolean }

export interface DebugState {
  status: 'off' | 'starting' | 'running' | 'stopped'
  name: string | null
  sessions: { id: number; name: string; threads: { id: number; name: string; stopped: boolean }[] }[]
  focus: { session: number; thread: number; frame: number } | null
  frames: Frame[]
  scopes: { name: string; ref: number; expensive: boolean }[]
  watches: Watch[]
  console: Line[]
  filters: Filter[]
  /** The line that is about to run, if it is in the folder. */
  at: { path: string; line: number } | null
  /** The terminal the program runs in. */
  terminal: number | null
  error: string | null
}

export const useDebug = create<DebugState>()(() => ({
  status: 'off', name: null, sessions: [], focus: null, frames: [], scopes: [], watches: [], console: [], filters: [], at: null, terminal: null, error: null
}))
