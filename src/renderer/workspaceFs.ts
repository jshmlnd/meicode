import type { MeicodeApi } from '../shared/api'

type Fs = MeicodeApi['fs']
let other: Fs | null = null

/** Files of the window: its own disk, or while joined to a LiveShare session, the host's. */
export const workspaceFs: Fs = new Proxy({} as Fs, { get: (_t, name: string) => (other ?? window.meicode.fs)[name as keyof Fs] })
export const useRemoteFs = (fs: Fs | null): void => void (other = fs)
