import { resolve } from 'node:path'
import { app, type BrowserWindow, ipcMain, Menu } from 'electron'
import { registerIpc } from './ipc'
import { allowMedia, serveMedia } from './media'
import { checkForUpdates, updatesAtStart } from './updates'
import { contextFor, createWindow, onlyOwnFiles } from './windows'

function folderArg(): string | null {
  const i = process.argv.indexOf('--folder')
  const value = i >= 0 ? process.argv[i + 1] : undefined
  return value ? resolve(value) : null
}

allowMedia()
void app.whenReady().then(() => {
  onlyOwnFiles()
  registerIpc()
  serveMedia()
  const onWindow = (name: string, run: (win: BrowserWindow) => unknown) =>
    ipcMain.handle(`window:${name}`, (e) => run(contextFor(e.sender).win))
  onWindow('minimize', (win) => win.minimize())
  onWindow('toggleMaximize', (win) => (win.isMaximized() ? win.unmaximize() : win.maximize()))
  onWindow('close', (win) => win.close())
  onWindow('isMaximized', (win) => win.isMaximized())
  onWindow('toggleFullScreen', (win) => win.setFullScreen(!win.isFullScreen()))
  onWindow('toggleDevTools', (win) => win.webContents.toggleDevTools())
  ipcMain.handle('window:edit', (e, action: string) => {
    if (action === 'undo' || action === 'redo' || action === 'cut' || action === 'copy' || action === 'paste') e.sender[action]()
  })
  ipcMain.handle('app:quit', () => app.quit())
  ipcMain.handle('app:checkForUpdates', () => checkForUpdates())
  ipcMain.handle('app:updatesAtStart', () => updatesAtStart())
  // The page draws the menus and handles their keys. These two must work even if the page does not.
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'View', submenu: [{ role: 'toggleDevTools' }, { role: 'togglefullscreen' }] }]))
  createWindow(folderArg())
})
app.on('window-all-closed', () => app.quit())
