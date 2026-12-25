import { open } from '../editor/actions'
import { errorText } from '../errors'
import { type SettingsSection, useStore } from '../store'
import type { Settings } from '../../shared/api'
import { toast } from '../ui/toast'

export function openSettings(section?: SettingsSection): void {
  if (section) useStore.setState({ settingsSection: section })
  open({ kind: 'preferences' })
}

export const setSetting = <K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> =>
  window.meicode.settings.set(key, value).catch((e: unknown) => void toast('Could not change the setting', { description: errorText(e) }))
