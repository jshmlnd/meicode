import { toggleCompletions } from './agent/completions'
import { forgetCommand, pickCheckpoint } from './agent/restore'
import { registerCommand } from './commands'
import { closeActive, cycle, open, saveActive, split, togglePreview } from './editor/actions'
import { formatActive } from './editor/format'
import { installFile } from './extensions/ExtensionsView'
import { DEBUG_COMMANDS } from './debug/actions'
import { reopenInContainer, reopenLocally } from './container/actions'
import { askForCode, leave, startSharing } from './liveshare/share'
import { pickColorTheme, pickIconTheme } from './extensions/load'
import { cancelClone, pickClone } from './github/clone'
import { clearHistory, pickDeleted } from './history/history'
import { revealActive } from './explorer/Explorer'
import { restartServers } from './lsp/manager'
import { quickOpen, showCommands } from './palette/Palette'
import { pickReview } from './review/state'
import { pickBranch, popStash, publish, pull, push, stash } from './scm/git'
import { showSearch } from './search/SearchView'
import { showTerminal } from './panel/TerminalView'
import { useStore } from './store'
import { finishBranch, openWorkflow, startBranch } from './workflow/actions'

const state = () => useStore.getState()

export function registerDefaultCommands(): () => void {
  const offs = [
    { id: 'palette.commands', title: 'Show All Commands', keybinding: 'Ctrl+Shift+P', run: showCommands },
    { id: 'palette.files', title: 'Go to File…', keybinding: 'Ctrl+P', run: () => void quickOpen() },
    { id: 'file.save', title: 'File: Save', keybinding: 'Ctrl+S', notInTerminal: true, run: () => void saveActive() },
    { id: 'editor.format', title: 'Format Document', keybinding: 'Shift+Alt+F', notInTerminal: true, run: () => void formatActive() },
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
    { id: 'view.scm', title: 'View: Show Source Control', keybinding: 'Ctrl+Shift+G', run: () => state().showSideView('scm') },
    { id: 'view.extensions', title: 'View: Show Extensions', keybinding: 'Ctrl+Shift+X', run: () => state().showSideView('extensions') },
    { id: 'view.github', title: 'View: Show GitHub', run: () => state().showSideView('github') },
    { id: 'extensions.file', title: 'Extensions: Install from VSIX…', run: () => void installFile() },
    { id: 'view.right', title: 'View: Toggle AI, Notes & TODO', keybinding: 'Ctrl+Alt+B', run: () => state().toggleRight() },
    { id: 'view.agent', title: 'View: Show AI', keybinding: 'Ctrl+Alt+I', run: () => state().showRight('agent') },
    { id: 'view.notes', title: 'View: Show Notes', run: () => state().showRight('notes') },
    { id: 'view.todo', title: 'View: Show TODO', run: () => state().showRight('todo') },
    { id: 'view.outline', title: 'View: Show Outline', run: () => state().showRight('outline') },
    { id: 'view.history', title: 'View: Show History', run: () => state().showRight('history') },
    { id: 'history.deleted', title: 'Local History: Restore Deleted File…', run: () => void pickDeleted() },
    { id: 'history.clear', title: 'Local History: Clear All…', run: () => void clearHistory() },
    ...DEBUG_COMMANDS,
    { id: 'view.share', title: 'View: Show LiveShare', run: () => state().showSideView('share') },
    { id: 'liveshare.share', title: 'LiveShare: Share This Folder', run: () => void startSharing() },
    { id: 'liveshare.join', title: 'LiveShare: Join Session…', run: askForCode },
    { id: 'liveshare.stop', title: 'LiveShare: Stop Sharing or Leave', run: () => void leave() },
    { id: 'container.reopen', title: 'Dev Containers: Reopen in Container', run: () => void reopenInContainer() },
    { id: 'container.local', title: 'Dev Containers: Reopen Locally', run: () => void reopenLocally() },
    { id: 'view.debug', title: 'View: Show Run and Debug', keybinding: 'Ctrl+Shift+D', run: () => state().showSideView('debug') },
    { id: 'view.preview', title: 'View: Toggle Markdown Preview', run: togglePreview },
    { id: 'git.branch', title: 'Git: Switch or Create Branch…', run: () => void pickBranch() },
    { id: 'git.pull', title: 'Git: Pull', run: () => void pull() },
    { id: 'git.push', title: 'Git: Push', run: () => void push() },
    { id: 'git.publish', title: 'Git: Publish Branch', run: () => void publish() },
    { id: 'git.stash', title: 'Git: Stash', run: () => void stash() },
    { id: 'git.clone', title: 'Git: Clone…', run: () => void pickClone() },
    { id: 'git.cancelClone', title: 'Git: Cancel Clone', run: cancelClone },
    { id: 'git.popStash', title: 'Git: Pop Stash', run: () => void popStash() },
    { id: 'workflow.open', title: 'Workflow: Open', run: openWorkflow },
    { id: 'workflow.start', title: 'Workflow: Start Branch…', run: () => void startBranch() },
    { id: 'workflow.finish', title: 'Workflow: Finish Branch', run: () => void finishBranch() },
    { id: 'agent.restore', title: 'AI: Restore Checkpoint…', run: () => void pickCheckpoint() },
    { id: 'agent.forget', title: 'AI: Forget Allowed Command…', run: () => void forgetCommand() },
    { id: 'agent.completions', title: 'AI: Toggle Inline Completions', run: toggleCompletions },
    { id: 'review.start', title: 'AI: Review My Changes…', run: () => void pickReview() },
    { id: 'languages.restart', title: 'Languages: Restart Servers', run: () => void restartServers() },
    { id: 'explorer.reveal', title: 'File: Reveal Active File in Explorer', run: revealActive },
    { id: 'workspace.open', title: 'File: Open Folder…', run: () => void window.meicode.workspace.openFolder() },
    { id: 'workspace.newWindow', title: 'File: New Window', run: () => void window.meicode.workspace.newWindow() },
    { id: 'settings.open', title: 'Preferences: Open Settings (JSON)', keybinding: 'Ctrl+,', run: () => open({ kind: 'settings' }) },
    { id: 'settings.colorTheme', title: 'Preferences: Color Theme…', run: pickColorTheme },
    { id: 'settings.iconTheme', title: 'Preferences: File Icon Theme…', run: pickIconTheme }
  ].map(registerCommand)
  return () => offs.forEach((off) => off())
}
