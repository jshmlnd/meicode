import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PREFIX = 'meicode-run-'
const DAY = 24 * 60 * 60 * 1000

function remove(dir: string): void {
  try {
    // A closing app holds on to its files for a moment.
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  } catch (e) {
    // Leftovers must not fail the tests; a later run removes them.
    console.warn(`Could not remove ${dir}:`, e)
  }
}

/** Global setup of both test runners: whatever the tests put in the temp folder goes away with the run. */
export default function setup(): () => void {
  const base = tmpdir()
  const { TEMP, TMP } = process.env
  // A run that was killed never got to its teardown.
  for (const name of readdirSync(base).filter((n) => n.startsWith(PREFIX))) {
    const dir = join(base, name)
    if (Date.now() - (statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > DAY) remove(dir)
  }
  const run = mkdtempSync(join(base, PREFIX))
  // Workers inherit these, and tmpdir() reads them.
  process.env['TEMP'] = process.env['TMP'] = run
  return () => {
    restore('TEMP', TEMP)
    restore('TMP', TMP)
    remove(run)
  }
}

function restore(key: 'TEMP' | 'TMP', value: string | undefined): void {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
