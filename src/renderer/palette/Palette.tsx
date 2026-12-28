import { useState } from 'react'
import { CommandPalette } from '@/components/command-palette'
import { open } from '../editor/actions'
import { allCommands, keyOf } from '../commands'
import { useStore } from '../store'
import { type Pick, rank } from './rank'

export interface PaletteState {
  /** Differs each time it is opened, so it starts empty. */
  id: number
  placeholder: string
  items: Pick[]
  /** '>' lists the commands instead. */
  query: string
  /** An extra last row built from what is typed. */
  create?: (typed: string) => Pick
}

let opened = 0

export function pick(placeholder: string, items: Pick[], query = '', create?: PaletteState['create']): void {
  useStore.setState({ palette: { id: ++opened, placeholder, items, query, create } })
}

export const showCommands = (): void => pick('Type a command', [], '>')

export async function quickOpen(): Promise<void> {
  if (!useStore.getState().root) return showCommands()
  const files = await window.meicode.search.files()
  pick(
    'Search files by name (type > for commands)',
    files.map((path) => ({ label: path, run: () => open({ kind: 'file', path }) }))
  )
}

const commandItems = (): Pick[] =>
  // Each key gets a cap of its own.
  allCommands().map((c) => ({ label: c.title, detail: keyOf(c)?.replaceAll('+', ' '), run: c.run }))

export function Palette() {
  const palette = useStore((s) => s.palette)
  return palette && <Open key={palette.id} palette={palette} />
}

function Open({ palette }: { palette: PaletteState }) {
  const [typed, setTyped] = useState('')
  const commands = !palette.create && (palette.query === '>' || typed.startsWith('>'))
  const query = commands ? typed.replace(/^>/, '').trim() : typed
  const results = rank(commands ? commandItems() : palette.items, query)
  if (palette.create) results.push(palette.create(typed.trim()))
  // Not one that was opened by what was picked in this one.
  const close = () => useStore.setState((s) => (s.palette === palette ? { palette: null } : {}))
  return (
    // MeiUI's palette does not tell what is typed, but its field does.
    <div className="contents" onChange={(e) => setTyped((e.target as HTMLInputElement).value)}>
      <CommandPalette
        open
        onOpenChange={(on) => !on && close()}
        hotkey=""
        size="sm"
        label={palette.placeholder}
        placeholder={palette.placeholder}
        emptyLabel="No matches"
        groups={[
          {
            items: results.map((item, i) => ({
              // `rank` has chosen and sorted these. The palette would filter them again, so every row fits what is typed,
              // and a new id makes it look at that anew.
              id: `${i}|${typed}|`,
              keywords: [typed],
              label: item.label,
              shortcut: commands ? item.detail : item.detail?.replaceAll(' ', '\u00a0'),
              onSelect: () => {
                close()
                item.run()
              }
            }))
          }
        ]}
      />
    </div>
  )
}
