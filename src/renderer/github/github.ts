import { create } from 'zustand'
import type { MeicodeApi } from '../../shared/api'
import { errorText } from '../errors'
import { useStore } from '../store'

type State = Awaited<ReturnType<MeicodeApi['github']['state']>>
type Overview = Awaited<ReturnType<MeicodeApi['github']['overview']>>

interface GitHubState extends State {
  signing: { code: string; url: string } | null
  overview: Overview | null
  error: string | null
  busy: boolean
  cloning: boolean
}

export const useGitHub = create<GitHubState>()(() => ({
  signedIn: false, repo: null, configured: false, signing: null, overview: null, error: null, busy: false, cloning: false
}))
const { setState: set, getState: get } = useGitHub

let latest = 0

/** Asks GitHub only while the view shows. What was shown stays when that fails. */
export async function refreshGitHub(keepError = false): Promise<void> {
  const id = ++latest
  const { github } = window.meicode
  set({ busy: true, ...(keepError ? {} : { error: null }) })
  try {
    const state = await github.state()
    if (id !== latest) return
    set({ ...state, ...(state.signedIn && state.repo ? {} : { overview: null }) })
    if (!state.signedIn || !state.repo || useStore.getState().sideView !== 'github') return
    const overview = await github.overview()
    if (id === latest) set({ overview })
  } catch (e) {
    if (id === latest) set({ error: errorText(e) })
  } finally {
    if (id === latest) set({ busy: false })
  }
}

export async function signIn(): Promise<void> {
  set({ error: null })
  try {
    set({ signing: await window.meicode.github.signIn() })
  } catch (e) {
    set({ error: errorText(e) })
  }
}

export function cancelSignIn(): void {
  window.meicode.github.cancelSignIn()
  set({ signing: null })
}

export function connectGitHub(): () => void {
  const refreshShown = () => {
    if (useStore.getState().sideView === 'github') void refreshGitHub()
  }
  const stops = [
    window.meicode.github.onChange((error) => {
      set({ signing: null, ...(error === null ? {} : { error }) })
      // What signed out says why, and so does a sign-in that failed.
      void refreshGitHub(true)
    }),
    useStore.subscribe((s, before) => {
      const opened = s.sideView === 'github' && before.sideView !== 'github'
      const id = s.settings?.['github.clientId'] !== before.settings?.['github.clientId']
      if (opened || (id && s.sideView === 'github')) refreshShown()
    })
  ]
  window.addEventListener('focus', refreshShown)
  return () => {
    stops.forEach((stop) => stop())
    window.removeEventListener('focus', refreshShown)
  }
}

export const isSignedIn = (): boolean => get().signedIn
