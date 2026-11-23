import { registerCommand } from './commands'
import { closeActive, cycle, open, saveActive, split } from './editor/actions'
import { revealActive } from './explorer/Explorer'
import { quickOpen, showCommands } from './palette/Palette'
import { showSearch } from './search/SearchView'
import { showTerminal } from './panel/TerminalView'
import { useStore } from './store'

const state = () => useStore.getState()

export function registerDefaultCommands(): () => void {
  const offs = [
    { id: 'palette.commands', title: 'Show All Commands', keybinding: 'Ctrl+Shift+P', run: showCommands },
    { id: 'palette.files', title: 'Go to File…', keybinding: 'Ctrl+P', run: () => void quickOpen() },
    { id: 'file.save', title: 'File: Save', keybinding: 'Ctrl+S', notInTerminal: true, run: () => void saveActive() },
    { id: 'file.close', title: 'View: Close Editor', keybinding: 'Ctrl+W', notInTerminal: true, run: closeActive },
    { id: 'view.split', title: 'View: Split Editor Right', keybinding: 'Ctrl+\\', notInTerminal: true, run: split },
    { id: 'view.nextTab', title: 'View: Next Editor', keybinding: 'Ctrl+Tab', run: () => cycle(1) },
    { id: 'view.previousTab', title: 'View: Previous Editor', keybinding: 'Ctrl+Shift+Tab', run: () => cycle(-1) },
    { id: 'view.sideBar', title: 'View: Toggle Side Bar', keybinding: 'Ctrl+B', run: () => state().toggleSideBar() },
    { id: 'view.panel', title: 'View: Toggle Panel', keybinding: 'Ctrl+J', run: () => state().togglePanel() },
    { id: 'view.terminal', title: 'View: Show Terminal', keybinding: 'Ctrl+`', run: showTerminal },
    { id: 'view.output', title: 'View: Show Output', run: () => state().showPanel('output') },
    { id: 'view.explorer', title: 'View: Show Explorer', keybinding: 'Ctrl+Shift+E', run: () => state().showSideView('explorer') },
    { id: 'view.search', title: 'View: Show Search', keybinding: 'Ctrl+Shift+F', run: showSearch },
    { id: 'explorer.reveal', title: 'File: Reveal Active File in Explorer', run: revealActive },
    { id: 'workspace.open', title: 'File: Open Folder…', run: () => void window.meicode.workspace.openFolder() },
    { id: 'workspace.newWindow', title: 'File: New Window', run: () => void window.meicode.workspace.newWindow() },
    { id: 'settings.open', title: 'Preferences: Open Settings (JSON)', keybinding: 'Ctrl+,', run: () => open({ kind: 'settings' }) }
  ].map(registerCommand)
  return () => offs.forEach((off) => off())
}
