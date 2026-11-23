/** Electron wraps errors from the main process; show only what went wrong. */
export const errorText = (e: unknown): string =>
  (e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
