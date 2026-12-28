import { useEffect, useState } from 'react'
import symbol from '../../../resources/meicode-logo-kit/svg/meicode-symbol-color-on-dark.svg'
import { Button } from '@/components/button'
import { MenuButtons, type MenuButtonsItem } from '@/components/menu-buttons'
import { TitleBar as Bar } from '@/components/title-bar'
import { Tooltip } from '@/components/tooltip'
import { allCommands, keyOf, runCommand } from '../commands'
import { useDebug } from '../debug/state'
import { activeTab, docKey } from '../editor/tabs'
import { useContainer } from '../container/state'
import { openRecent, useRecent } from '../explorer/recent'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/Icon'
import { fromMenu } from './menuFocus'
import { Notices } from './Notices'

/** Commands are registered after the first draw. */
function shortcut(id: string): string | undefined {
  const command = allCommands().find((c) => c.id === id)
  return command && (keyOf(command) ?? command.hint)
}

/** A row that runs a command and shows its shortcut. */
function item(id: string, label: string, disabled = false): MenuButtonsItem {
  return { label, disabled, shortcut: shortcut(id), onSelect: () => fromMenu(() => runCommand(id)) }
}

export function TitleBar() {
  const root = useStore((s) => s.root)
  const container = useContainer((s) => s.inside)
  const unsaved = useStore((s) => s.dirty.length > 0)
  const settings = useStore((s) => s.settings)
  const hasText = useStore((s) => {
    const tab = activeTab(s.editor)
    return !!tab && tab.kind !== 'workflow' && docKey(tab) !== null
  })
  const isFile = useStore((s) => activeTab(s.editor)?.kind === 'file')
  const debugging = useDebug((s) => s.status !== 'idle')
  const paused = useDebug((s) => s.status === 'paused')
  const recent = useRecent((s) => s.list)
  const [maximized, setMaximized] = useState(false)
  const { window: win } = window.meicode
  useEffect(() => {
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
        item('help.tour', 'Take the Tour'),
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
      variant="command"
      onCommand={() => runCommand('palette.files')}
      shortcut={shortcut('palette.files')}
      color="var(--title-bar)"
      icon={<img src={symbol} alt="" draggable={false} className="size-6" />}
      title={root ? root.split(/[\\/]/).pop()! : 'No folder open'}
      subtitle={container ? `Dev Container: ${container}` : 'meicode'}
      unsaved={unsaved}
      maximized={maximized}
      onMaximizedChange={() => void win.toggleMaximize()}
      onMinimize={() => void win.minimize()}
      onClose={() => void win.close()}
      className="shrink-0 border-0"
      actions={
        <>
          <LayoutToggles />
          <Notices />
        </>
      }
    >
      <MenuButtons menus={menus} />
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
    <Tooltip key={id} side="bottom" label={label}>
      <Button variant="ghost" size="sm" className={on ? 'w-8 px-0 text-(--accent-text)' : 'w-8 px-0'} aria-label={label} aria-pressed={on} onClick={() => runCommand(id)}>
        <Icon name={icon} />
      </Button>
    </Tooltip>
  ))
}
