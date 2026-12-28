import { create } from 'zustand'

/** Someone in the session, from their awareness state. */
export interface Who { clientId: number; name: string; color: number; file: string | null; line: number | null; self: boolean }

export interface ShareState {
  role: 'host' | 'guest' | null
  /** The code of a session this window hosts. */
  code: string | null
  /** The host's folder name, seen by a guest. */
  folder: string | null
  hostName: string | null
  busy: boolean
  error: string | null
  /** Why a joined session is over. */
  ended: string | null
  who: Who[]
  /** Whose view this window follows. */
  following: number | null
}

export const useShare = create<ShareState>()(() => ({
  role: null, code: null, folder: null, hostName: null, busy: false, error: null, ended: null, who: [], following: null
}))

/** Whether this window shows another person's folder. */
export const useGuest = (): boolean => useShare((s) => s.role === 'guest')
