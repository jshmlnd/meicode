import { create } from 'zustand'
import type { ContextMenuItem } from '@/components/context-menu'
import { errorText } from '../errors'
import { useStore } from '../store'
import { toast } from '../ui/toast'

/** The newest first. Every window shares the list on disk, so it is read again when this one gets the focus. */
export const useRecent = create<{ list: string[] }>()(() => ({ list: [] }))
export const refreshRecent = (): Promise<void> => window.meicode.workspace.recent().then((list) => useRecent.setState({ list }))

export const folderName = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder

export const openRecent = (folder: string, newWindow = false): void =>
  void window.meicode.workspace.open(folder, newWindow).catch(() => toast('Could not open folder', { description: folder }))

const forget = (folder: string) =>
  window.meicode.workspace.forget(folder).then((todos) => {
    if (todos > 0) toast(`Removed ${folderName(folder)}`, { description: `${todos === 1 ? 'Its open TODO is' : `Its ${todos} open TODOs are`} hidden until you open the folder again.` })
    return refreshRecent()
  }, (e: unknown) => void toast(`Could not remove ${folderName(folder)}`, { description: errorText(e) }))

/** What a right-click on a recent folder offers. */
export function folderMenu(folder: string): ContextMenuItem[] {
  const isOpen = folder === useStore.getState().root
  return [
    { label: 'Open', disabled: isOpen, onSelect: () => openRecent(folder) },
    { label: 'Open in New Window', onSelect: () => openRecent(folder, true) },
    { label: 'Copy Path', onSelect: () => void navigator.clipboard.writeText(folder) },
    'separator',
    // The open folder is always in the list.
    { label: 'Remove from Recent Folders', disabled: isOpen, onSelect: () => void forget(folder) }
  ]
}
