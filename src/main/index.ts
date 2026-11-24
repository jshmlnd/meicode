import { resolve } from 'node:path'
import { app, BrowserWindow, dialog, Menu } from 'electron'
import { registerIpc } from './ipc'
import { contextFor, createWindow, onlyOwnFiles, onRecentChanged, openFolderDialog, recentFolders, setRoot } from './windows'

function folderArg(): string | null {
  const i = process.argv.indexOf('--folder')
  const value = i >= 0 ? process.argv[i + 1] : undefined
  return value ? resolve(value) : null
}

function inFocusedWindow(run: (ctx: ReturnType<typeof contextFor>) => void | Promise<void>): void {
  const win = BrowserWindow.getFocusedWindow()
  const ctx = win ? contextFor(win.webContents) : createWindow(null)
  Promise.resolve()
    .then(() => run(ctx))
    .catch((e: Error) => dialog.showErrorBox('meicode', e.message))
}

function buildMenu(): void {
  const recent = recentFolders()
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { label: 'New Window', accelerator: 'Ctrl+Shift+N', click: () => void createWindow(null) },
          { label: 'Open Folder…', accelerator: 'Ctrl+O', click: () => inFocusedWindow(openFolderDialog) },
          {
            label: 'Open Recent',
            enabled: recent.length > 0,
            submenu: recent.map((f) => ({ label: f, click: () => inFocusedWindow((ctx) => setRoot(ctx, f)) }))
          },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { label: 'View', submenu: [{ role: 'toggleDevTools' }, { role: 'togglefullscreen' }] }
    ])
  )
}

void app.whenReady().then(() => {
  onlyOwnFiles()
  registerIpc()
  buildMenu()
  onRecentChanged(buildMenu)
  createWindow(folderArg())
})
app.on('window-all-closed', () => app.quit())
