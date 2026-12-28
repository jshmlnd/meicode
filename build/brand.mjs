// Gives the Electron that "npm run dev" starts Meicode's name and icon, because Task Manager and the taskbar read them
// from the program itself. electron-builder does the same for the packaged one.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'

const NAME = 'Meicode'
const root = join(import.meta.dirname, '..')
const exe = process.argv[2] ?? join(root, 'node_modules/electron/dist/electron.exe')
const old = `${exe}.old`

try {
  rmSync(old, { force: true })
} catch {
  // Still running. The next start removes it.
}
// Electron downloads it when it is first used.
if (process.platform !== 'win32' || !existsSync(exe)) process.exit()

const program = NtExecutable.from(readFileSync(exe))
const resources = NtExecutableResource.from(program)
const [version] = Resource.VersionInfo.fromEntries(resources.entries)
const [language] = version.getAllLanguagesForStringValues()
if (version.getStringValues(language).FileDescription === NAME) process.exit()

version.setStringValues(language, { FileDescription: NAME, ProductName: NAME })
version.outputToResourceEntries(resources.entries)
const icons = Data.IconFile.from(readFileSync(join(root, 'resources/meicode-logo-kit/icons/app-icon.ico'))).icons.map((i) => i.data)
for (const { id, lang } of Resource.IconGroupEntry.fromEntries(resources.entries)) {
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, id, lang, icons)
}
resources.outputResource(program)
writeFileSync(`${exe}.new`, Buffer.from(program.generate()))
// Windows lets a running program be renamed, but not written.
if (existsSync(old)) rmSync(`${exe}.new`)
else {
  renameSync(exe, old)
  renameSync(`${exe}.new`, exe)
  try {
    rmSync(old)
  } catch {
    // As above.
  }
}
