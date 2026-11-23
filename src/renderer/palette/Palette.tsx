import { Command } from 'cmdk'
import { useEffect, useState } from 'react'
import { open } from '../editor/actions'
import { allCommands } from '../commands'
import { useStore } from '../store'
import { type Pick, rank } from './rank'

export interface PaletteState {
  placeholder: string
  items: Pick[]
  query: string
  /** An extra last row built from what is typed. */
  create?: (typed: string) => Pick
}

export function pick(placeholder: string, items: Pick[], query = '', create?: PaletteState['create']): void {
  useStore.setState({ palette: { placeholder, items, query, create } })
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
  allCommands().map((c) => ({ label: c.title, detail: c.keybinding, run: c.run }))

export function Palette() {
  const palette = useStore((s) => s.palette)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState('')
  useEffect(() => setQuery(palette?.query ?? ''), [palette])

  const close = () => useStore.setState({ palette: null })
  const commands = query.startsWith('>') && !palette?.create
  const results = palette ? rank(commands ? commandItems() : palette.items, commands ? query.slice(1).trim() : query) : []
  if (palette?.create) results.push(palette.create(query.trim()))
  const first = results[0]?.label ?? ''
  useEffect(() => setActive(first), [first, query])

  return (
    <Command.Dialog
      open={!!palette}
      onOpenChange={(on) => !on && close()}
      label={palette?.placeholder ?? 'Palette'}
      shouldFilter={false}
      value={active}
      onValueChange={setActive}
      className="palette"
      overlayClassName="palette-overlay"
      loop
    >
      <Command.Input value={query} onValueChange={setQuery} placeholder={palette?.placeholder} />
      <Command.List>
        <Command.Empty className="empty">No matches</Command.Empty>
        {results.map((item) => (
          <Command.Item
            key={item.label}
            value={item.label}
            onSelect={() => {
              close()
              item.run()
            }}
          >
            <span>{item.label}</span>
            {item.detail && <kbd>{item.detail}</kbd>}
          </Command.Item>
        ))}
      </Command.List>
    </Command.Dialog>
  )
}
