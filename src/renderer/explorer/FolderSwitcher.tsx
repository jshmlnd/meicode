import { AppWindow } from 'lucide-react'
import { AccountSwitcher } from '@/components/account-switcher'
import { useStore } from '../store'
import { folderMenu, folderName, openRecent, useRecent } from './recent'

/** The open folder, and the recent ones to go to. */
export function FolderSwitcher() {
  const root = useStore((s) => s.root)!
  const recent = useRecent((s) => s.list)
  const { workspace } = window.meicode
  return (
    <AccountSwitcher
      label="Folder"
      size="sm"
      className="min-w-0 flex-1 rounded-xl p-1.5"
      accounts={[...new Set([root, ...recent])].map((folder) => ({ id: folder, name: folderName(folder), detail: folder }))}
      value={root}
      onValueChange={(folder) => openRecent(folder)}
      menuOf={folderMenu}
      addLabel="Open Folder…"
      onAdd={() => void workspace.openFolder()}
      actions={[{ label: 'New Window', icon: <AppWindow />, onSelect: () => void workspace.newWindow() }]}
    />
  )
}
