import { useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { MenuButtons, type MenuButtonsItem } from '@/components/menu-buttons'
import { TitleBar as Bar } from '@/components/title-bar'
import { Tooltip } from '@/components/tooltip'
import { allCommands, keyOf, runCommand } from '../commands'
import { useDebug } from '../debug/state'
import { activeTab, docKey } from '../editor/tabs'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/Icon'
import { fromMenu } from './menuFocus'
import { openRecent } from './Welcome'

/** A row that runs a command and shows its shortcut. */
function item(id: string, label: string, disabled = false): MenuButtonsItem {
  const command = allCommands().find((c) => c.id === id)
  return { label, disabled, shortcut: command && (keyOf(command) ?? command.hint), onSelect: () => fromMenu(() => runCommand(id)) }
}

export function TitleBar() {
  const root = useStore((s) => s.root)
  const unsaved = useStore((s) => s.dirty.length > 0)
  const settings = useStore((s) => s.settings)
  const hasText = useStore((s) => {
    const tab = activeTab(s.editor)
    return !!tab && tab.kind !== 'workflow' && docKey(tab) !== null
  })
  const isFile = useStore((s) => activeTab(s.editor)?.kind === 'file')
  const debugging = useDebug((s) => s.status !== 'idle')
  const paused = useDebug((s) => s.status === 'paused')
  const [recent, setRecent] = useState<string[]>([])
  const [maximized, setMaximized] = useState(false)
  const { window: win, workspace } = window.meicode
  useEffect(() => {
    void workspace.recent().then(setRecent)
    void win.isMaximized().then(setMaximized)
    return win.onMaximized(setMaximized)
  }, [])

  const menus: { label: string; items: MenuButtonsItem[] }[] = [
    {
      label: 'File',
      items: [
        item('file.newText', 'New Text File'),
        item('file.new', 'New File', !root),
        item('workspace.newWindow', 'New Window'),
        'separator',
        item('workspace.open', 'Open Folder…'),
        {
          label: 'Open Recent',
          disabled: recent.length === 0,
          items: recent.map((folder) => ({ label: folder, onSelect: () => openRecent(folder) }))
        },
        'separator',
        item('file.save', 'Save', !hasText),
        item('file.saveAs', 'Save as', !hasText),
        { label: 'Autosave', checked: !!settings?.['files.autoSave'], onSelect: () => fromMenu(() => runCommand('file.autosave')) },
        'separator',
        {
          label: 'Preferences',
          items: [
            item('settings.open', 'Settings'),
            item('settings.shortcuts', 'Keyboard Shortcuts'),
            item('settings.snippets', 'Snippets'),
            item('settings.extensions', 'Extensions'),
            item('settings.json', 'Settings (JSON)')
          ]
        },
        'separator',
        { label: 'Exit', onSelect: () => void win.quit() }
      ]
    },
    {
      label: 'Edit',
      items: [
        item('edit.undo', 'Undo'),
        item('edit.redo', 'Redo'),
        'separator',
        item('edit.cut', 'Cut'),
        item('edit.copy', 'Copy'),
        item('edit.paste', 'Paste'),
        'separator',
        item('edit.find', 'Find', !hasText),
        item('edit.replace', 'Replace', !hasText),
        'separator',
        item('view.search', 'Find in Files', !root),
        item('edit.replaceInFiles', 'Replace in Files', !root)
      ]
    },
    {
      label: 'View',
      items: [
        item('view.explorer', 'Explorer'),
        item('view.search', 'Search'),
        item('view.scm', 'Source Control'),
        item('view.debug', 'Run and Debug'),
        'separator',
        item('view.sideBar', 'Toggle Primary Side Bar'),
        item('view.panel', 'Toggle Panel'),
        item('view.right', 'Toggle Secondary Side Bar'),
        'separator',
        { label: 'Toggle Developer Tools', shortcut: 'Ctrl+Shift+I', onSelect: () => void win.toggleDevTools() },
        { label: 'Toggle Full Screen', shortcut: 'F11', onSelect: () => void win.toggleFullScreen() }
      ]
    },
    {
      label: 'Run',
      items: [
        item('debug.start', paused ? 'Continue' : 'Start Debugging', !root || (debugging && !paused)),
        item('debug.stop', 'Stop Debugging', !debugging),
        item('run.file', 'Run without Debugging', !isFile),
        item('debug.restart', 'Restart Debugging', !debugging),
        'separator',
        item('debug.breakpoint', 'Toggle Breakpoint', !isFile),
        'separator',
        item('debug.install', 'Install Additional Debuggers')
      ]
    },
    {
      label: 'Terminal',
      items: [
        item('terminal.new', 'New Terminal'),
        item('terminal.split', 'Split Terminal'),
        item('terminal.window', 'New Terminal Window'),
        'separator',
        item('terminal.task', 'Run Task', !root),
        item('terminal.build', 'Run Build Task', !root),
        item('terminal.file', 'Run Active File', !isFile),
        item('terminal.selection', 'Run Selected Text', !hasText)
      ]
    },
    {
      label: 'Help',
      items: [
        item('palette.commands', 'Show All Commands'),
        item('help.docs', 'Documentation'),
        item('help.notes', 'Show Release Notes'),
        item('settings.shortcuts', 'Keyboard Shortcuts'),
        'separator',
        item('help.issue', 'Report Issue'),
        'separator',
        item('help.license', 'View License'),
        item('help.privacy', 'Privacy Policy'),
        'separator',
        item('help.updates', 'Check for Updates'),
        item('help.about', 'About')
      ]
    }
  ]

  return (
    <Bar
      color="var(--title-bar)"
      title={root ? root.split(/[\\/]/).pop()! : 'No folder open'}
      subtitle="meicode"
      unsaved={unsaved}
      maximized={maximized}
      onMaximizedChange={() => void win.toggleMaximize()}
      onMinimize={() => void win.minimize()}
      onClose={() => void win.close()}
      className="shrink-0"
      actions={<LayoutToggles />}
    >
      <MenuButtons variant="gooey" menus={menus} />
    </Bar>
  )
}

function LayoutToggles() {
  const side = useStore((s) => s.sideView !== null)
  const panel = useStore((s) => s.panelOpen)
  const right = useStore((s) => s.rightOpen)
  const toggles: { id: string; label: string; icon: IconName; on: boolean }[] = [
    { id: 'view.sideBar', label: 'Toggle Primary Side Bar', icon: 'sideLeft', on: side },
    { id: 'view.panel', label: 'Toggle Panel', icon: 'panelBottom', on: panel },
    { id: 'view.right', label: 'Toggle Secondary Side Bar', icon: 'sideRight', on: right }
  ]
  return toggles.map(({ id, label, icon, on }) => (
    <Tooltip key={id} variant="gooey" side="bottom" label={label}>
      <Button variant="ghost" size="sm" className={on ? 'w-8 px-0 text-(--accent-text)' : 'w-8 px-0'} aria-label={label} aria-pressed={on} onClick={() => runCommand(id)}>
        <Icon name={icon} />
      </Button>
    </Tooltip>
  ))
}
