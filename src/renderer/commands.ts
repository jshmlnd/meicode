export interface Command {
  id: string
  title: string
  keybinding?: string
  /** The terminal's shell keeps this key when it has focus. */
  notInTerminal?: boolean
  /** While this is false the key means something else. */
  when?: () => boolean
  run: () => void
}

const commands = new Map<string, Command>()

export function registerCommand(c: Command): () => void {
  if (commands.has(c.id)) throw new Error(`Command ${c.id} is already registered`)
  commands.set(c.id, c)
  return () => void commands.delete(c.id)
}

export const allCommands = (): Command[] => [...commands.values()]
export const runCommand = (id: string): void => commands.get(id)?.run()

export function matchKeybinding(e: KeyboardEvent): Command | undefined {
  const pressed = [e.ctrlKey && 'CTRL', e.shiftKey && 'SHIFT', e.altKey && 'ALT', e.metaKey && 'META', e.key.toUpperCase()]
    .filter(Boolean)
    .join('+')
  return allCommands().find((c) => c.keybinding?.toUpperCase() === pressed && (c.when?.() ?? true))
}
