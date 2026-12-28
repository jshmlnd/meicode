import { toggleCompletions } from './agent/completions'
import { forgetCommand, pickCheckpoint } from './agent/restore'
import { type Command, registerCommand } from './commands'
import { checkForUpdates } from './settings/updates'
import { closeActive, cycle, newText, open, saveActive, saveActiveAs, split, togglePreview } from './editor/actions'
import { formatActive } from './editor/format'
import { reopenInContainer, reopenLocally } from './container/actions'
import { type HelpPage } from './editor/tabs'
import { newFile, revealActive } from './explorer/Explorer'
import { cancelClone, pickClone } from './github/clone'
import { clearHistory, pickDeleted } from './history/history'
import { edit, find } from './layout/menuFocus'
import { startTour } from './layout/Tour'
import { restartServers } from './lsp/manager'
import { quickOpen, showCommands } from './palette/Palette'
import { pickReview } from './review/state'
import { pickBranch, popStash, publish, pull, push, stash } from './scm/git'
import { showReplace, showSearch } from './search/SearchView'
import { runActiveFile, runBuildTask, runSelection, runTask } from './panel/run'
import { newTerminal, showTerminal, splitTerminal } from './panel/TerminalView'
import { installDebuggers, restartDebugging, startDebugging, step, stopDebugging, toggleHere, useDebug } from './debug/state'
import { openSettings, setSetting } from './settings/open'
import { useStore } from './store'
import { REPO } from '../shared/repo'
import { morph } from './ui/morph'
import { toast } from './ui/toast'
import { finishBranch, openWorkflow, startBranch } from './workflow/actions'

const state = () => useStore.getState()
const help = (page: HelpPage) => open({ kind: 'help', page })
const inFolder = (run: () => void) => () => (state().root ? run() : void toast('Open a folder first'))

const debugging = () => useDebug.getState().status !== 'idle'

export function registerDefaultCommands(): () => void {
  const commands: Command[] = [
    { id: 'palette.commands', title: 'Show All Commands', keybinding: 'Ctrl+Shift+P', run: showCommands },
    { id: 'palette.files', title: 'Go to File…', keybinding: 'Ctrl+P', run: () => void quickOpen() },
    { id: 'file.new', title: 'File: New File', run: inFolder(newFile) },
    { id: 'file.newText', title: 'File: New Text File', keybinding: 'Ctrl+N', notInTerminal: true, run: newText },
    { id: 'file.save', title: 'File: Save', keybinding: 'Ctrl+S', notInTerminal: true, run: () => void saveActive() },
    { id: 'file.saveAs', title: 'File: Save as', keybinding: 'Ctrl+Shift+S', notInTerminal: true, run: () => void saveActiveAs() },
    { id: 'file.autosave', title: 'File: Toggle Autosave', run: () => void setSetting('files.autoSave', !state().settings?.['files.autoSave']) },
    { id: 'edit.undo', title: 'Edit: Undo', hint: 'Ctrl+Z', run: () => edit('undo') },
    { id: 'edit.redo', title: 'Edit: Redo', hint: 'Ctrl+Y', run: () => edit('redo') },
    { id: 'edit.cut', title: 'Edit: Cut', hint: 'Ctrl+X', run: () => edit('cut') },
    { id: 'edit.copy', title: 'Edit: Copy', hint: 'Ctrl+C', run: () => edit('copy') },
    { id: 'edit.paste', title: 'Edit: Paste', hint: 'Ctrl+V', run: () => edit('paste') },
    { id: 'edit.find', title: 'Edit: Find', hint: 'Ctrl+F', run: () => find(false) },
    { id: 'edit.replace', title: 'Edit: Replace', hint: 'Ctrl+H', run: () => find(true) },
    { id: 'edit.replaceInFiles', title: 'Edit: Replace in Files', keybinding: 'Ctrl+Shift+H', run: inFolder(showReplace) },
    { id: 'editor.format', title: 'Edit: Format Document', keybinding: 'Shift+Alt+F', notInTerminal: true, run: () => void formatActive() },
    { id: 'file.close', title: 'View: Close Editor', keybinding: 'Ctrl+W', notInTerminal: true, run: closeActive },
    { id: 'view.split', title: 'View: Split Editor Right', keybinding: 'Ctrl+\\', notInTerminal: true, run: split },
    { id: 'view.nextTab', title: 'View: Next Editor', keybinding: 'Ctrl+Tab', run: () => cycle(1) },
    { id: 'view.previousTab', title: 'View: Previous Editor', keybinding: 'Ctrl+Shift+Tab', run: () => cycle(-1) },
    { id: 'view.sideBar', title: 'View: Toggle Primary Side Bar', keybinding: 'Ctrl+B', run: () => morph(state().toggleSideBar) },
    { id: 'view.panel', title: 'View: Toggle Panel', keybinding: 'Ctrl+J', run: () => morph(state().togglePanel) },
    { id: 'view.terminal', title: 'View: Show Terminal', keybinding: 'Ctrl+`', run: showTerminal },
    { id: 'view.output', title: 'View: Show Output', run: () => state().showPanel('output') },
    { id: 'view.explorer', title: 'View: Show Explorer', keybinding: 'Ctrl+Shift+E', run: () => state().showSideView('explorer') },
    { id: 'view.search', title: 'View: Show Search', keybinding: 'Ctrl+Shift+F', run: showSearch },
    { id: 'view.scm', title: 'View: Show Source Control', keybinding: 'Ctrl+Shift+G', run: () => state().showSideView('scm') },
    { id: 'view.debug', title: 'View: Show Run and Debug', keybinding: 'Ctrl+Shift+D', run: () => state().showSideView('debug') },
    { id: 'view.github', title: 'View: Show GitHub', run: () => state().showSideView('github') },
    { id: 'view.skills', title: 'View: Show Skills', run: () => state().showSideView('skills') },
    { id: 'view.extensions', title: 'View: Show Extensions', keybinding: 'Ctrl+Shift+X', run: () => state().showSideView('extensions') },
    { id: 'view.right', title: 'View: Toggle Secondary Side Bar', keybinding: 'Ctrl+Alt+B', run: () => morph(state().toggleRight) },
    { id: 'view.agent', title: 'View: Show AI', keybinding: 'Ctrl+Alt+I', run: () => state().showRight('agent') },
    { id: 'view.notes', title: 'View: Show Notes', run: () => state().showRight('notes') },
    { id: 'view.todo', title: 'View: Show TODO', run: () => state().showRight('todo') },
    { id: 'view.preview', title: 'View: Toggle Preview', run: togglePreview },
    { id: 'todo.board', title: 'View: TODO Board', run: () => open({ kind: 'board' }) },
    { id: 'git.history', title: 'Git: Show Commit History', run: inFolder(() => open({ kind: 'history' })) },
    { id: 'view.outline', title: 'View: Show Outline', run: () => state().showRight('outline') },
    { id: 'view.history', title: 'View: Show Local History', run: () => state().showRight('history') },
    { id: 'history.deleted', title: 'Local History: Restore Deleted File…', run: () => void pickDeleted() },
    { id: 'history.clear', title: 'Local History: Clear All…', run: () => void clearHistory() },
    { id: 'container.reopen', title: 'Dev Containers: Reopen in Container', run: () => void reopenInContainer() },
    { id: 'container.local', title: 'Dev Containers: Reopen Locally', run: () => void reopenLocally() },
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
    { id: 'workspace.open', title: 'File: Open Folder…', keybinding: 'Ctrl+O', run: () => void window.meicode.workspace.openFolder() },
    { id: 'workspace.newWindow', title: 'File: New Window', keybinding: 'Ctrl+Shift+N', run: () => void window.meicode.workspace.newWindow() },
    { id: 'run.file', title: 'Run: Run without Debugging', keybinding: 'Ctrl+F5', run: () => void runActiveFile() },
    { id: 'debug.start', title: 'Run: Start Debugging', keybinding: 'F5', notInTerminal: true, run: () => void startDebugging() },
    { id: 'debug.stop', title: 'Run: Stop Debugging', keybinding: 'Shift+F5', enabled: debugging, run: () => void stopDebugging() },
    { id: 'debug.restart', title: 'Run: Restart Debugging', keybinding: 'Ctrl+Shift+F5', enabled: debugging, run: () => void restartDebugging() },
    { id: 'debug.pause', title: 'Run: Pause', keybinding: 'F6', enabled: debugging, run: () => void step('pause') },
    { id: 'debug.over', title: 'Run: Step Over', keybinding: 'F10', enabled: debugging, run: () => void step('next') },
    { id: 'debug.into', title: 'Run: Step Into', keybinding: 'F11', enabled: debugging, run: () => void step('stepIn') },
    { id: 'debug.out', title: 'Run: Step Out', keybinding: 'Shift+F11', enabled: debugging, run: () => void step('stepOut') },
    { id: 'debug.breakpoint', title: 'Run: Toggle Breakpoint', keybinding: 'F9', notInTerminal: true, run: toggleHere },
    { id: 'debug.install', title: 'Run: Install Additional Debuggers', run: () => void installDebuggers() },
    { id: 'terminal.new', title: 'Terminal: New Terminal', keybinding: 'Ctrl+Shift+`', run: () => newTerminal() },
    { id: 'terminal.split', title: 'Terminal: Split Terminal', keybinding: 'Ctrl+Shift+5', run: splitTerminal },
    { id: 'terminal.window', title: 'Terminal: New Terminal Window', run: () => void window.meicode.workspace.newTerminalWindow() },
    { id: 'terminal.task', title: 'Terminal: Run Task', run: () => void runTask() },
    { id: 'terminal.build', title: 'Terminal: Run Build Task', keybinding: 'Ctrl+Shift+B', run: () => void runBuildTask() },
    { id: 'terminal.file', title: 'Terminal: Run Active File', run: () => void runActiveFile() },
    { id: 'terminal.selection', title: 'Terminal: Run Selected Text', run: runSelection },
    { id: 'settings.open', title: 'Preferences: Open Settings', keybinding: 'Ctrl+,', run: () => openSettings() },
    { id: 'settings.shortcuts', title: 'Preferences: Keyboard Shortcuts', run: () => openSettings('shortcuts') },
    { id: 'settings.snippets', title: 'Preferences: Snippets', run: () => openSettings('snippets') },
    { id: 'settings.extensions', title: 'Preferences: Extensions', run: () => openSettings('extensions') },
    { id: 'settings.json', title: 'Preferences: Open settings.json', run: () => open({ kind: 'settings' }) },
    { id: 'help.docs', title: 'Help: Documentation', run: () => help('documentation') },
    { id: 'help.tour', title: 'Help: Take the Tour', run: startTour },
    { id: 'help.notes', title: 'Help: Show Release Notes', run: () => help('release-notes') },
    { id: 'help.issue', title: 'Help: Report Issue', run: () => void window.open(`${REPO}/issues/new`) },
    { id: 'help.license', title: 'Help: View License', run: () => help('license') },
    { id: 'help.privacy', title: 'Help: Privacy Policy', run: () => help('privacy') },
    { id: 'help.updates', title: 'Help: Check for Updates', run: checkForUpdates },
    { id: 'help.about', title: 'Help: About', run: () => help('about') }
  ]
  const offs = commands.map(registerCommand)
  return () => offs.forEach((off) => off())
}
