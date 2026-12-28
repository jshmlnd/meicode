import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useStore } from '../store'
import { toast } from '../ui/toast'
import { useContainer } from './state'

const api = () => window.meicode.container
const question = (folder: string) =>
  `Start the dev container of ${folder}? Its devcontainer.json can run commands on this computer and in Docker, and its language tools run in the container. Say yes only if you trust whoever wrote it.`

/** Starts the container and reloads the window inside it; a failure leaves the window as it was. */
export async function reopenInContainer(): Promise<void> {
  if (useContainer.getState().busy) return
  if (useContainer.getState().inside) return void toast('This window is already in its dev container.')
  useContainer.setState({ busy: true })
  try {
    if ((await api().reopen()) !== 'untrusted') return
    const { lsp, workspace } = window.meicode
    if ((await workspace.ask(question(useStore.getState().root!.split(/[\\/]/).pop()!), ['Trust and Start', 'Not now'])) !== 0) return
    await lsp.trust(true)
    await api().reopen()
  } catch (e) {
    toast('Could not reopen in the container', { description: errorText(e) })
  } finally {
    useContainer.setState({ busy: false })
  }
}

export async function reopenLocally(): Promise<void> {
  if (!useContainer.getState().inside) return void toast('This window is not in a dev container.')
  await api().reopenLocal().catch((e: unknown) => toast('Could not reopen locally', { description: errorText(e) }))
}

export const showContainer = (): void =>
  pick(`Dev Container: ${useContainer.getState().inside}`, [{ label: 'Reopen Locally', detail: 'The container goes on running', run: () => void reopenLocally() }])

/** Learns whether this folder has a dev container, and whether this window is in one. */
export function connectContainer(): () => void {
  void api().state().then((s) => useContainer.setState(s))
  return () => {}
}
