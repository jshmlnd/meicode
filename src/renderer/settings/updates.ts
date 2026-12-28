import { create } from 'zustand'
import type { UpdateInfo } from '../../shared/api'
import { errorText } from '../errors'
import { notify } from '../ui/toast'
import { openSettings } from './open'

export const useUpdates = create<{ checking: boolean; info: UpdateInfo | null; error: string | null }>()(() => ({ checking: false, info: null, error: null }))

/** A new version is also put behind the bell, once. */
function answered(info: UpdateInfo): void {
  if (info.newer && info.latest !== useUpdates.getState().info?.latest) {
    notify(`Meicode ${info.latest} is available`, { text: `You have ${info.current}.`, open: () => openSettings('updates') })
  }
  useUpdates.setState({ info })
}

/** Says nothing when it fails: nobody asked, and being offline is normal. */
export const checkAtStart = (): Promise<void> => window.meicode.window.updatesAtStart().then(answered, () => {})

/** Asks GitHub, and shows the answer in Settings. */
export function checkForUpdates(): void {
  openSettings('updates')
  if (useUpdates.getState().checking) return
  useUpdates.setState({ checking: true, error: null })
  window.meicode.window.checkForUpdates().then(
    (info) => {
      answered(info)
      useUpdates.setState({ checking: false })
    },
    (e: unknown) => useUpdates.setState({ checking: false, error: errorText(e) })
  )
}
