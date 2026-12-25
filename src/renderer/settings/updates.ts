import { create } from 'zustand'
import type { UpdateInfo } from '../../shared/api'
import { errorText } from '../errors'
import { openSettings } from './open'

export const useUpdates = create<{ checking: boolean; info: UpdateInfo | null; error: string | null }>()(() => ({ checking: false, info: null, error: null }))

/** Asks GitHub once, and shows the answer in Settings. */
export function checkForUpdates(): void {
  openSettings('updates')
  if (useUpdates.getState().checking) return
  useUpdates.setState({ checking: true, error: null })
  window.meicode.window.checkForUpdates().then(
    (info) => useUpdates.setState({ checking: false, info }),
    (e: unknown) => useUpdates.setState({ checking: false, error: errorText(e) })
  )
}
