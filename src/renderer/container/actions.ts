import { toast } from 'zjkm-ui/toaster'
import { errorText } from '../errors'
import { useContainer } from './state'

const api = () => window.meicode.container

/** Starts the container and reloads the window inside it; a failure leaves the window as it was. */
export async function reopenInContainer(): Promise<void> {
  if (!useContainer.getState().config || useContainer.getState().busy) return
  useContainer.setState({ busy: true })
  try {
    await api().reopen()
  } catch (e) {
    toast('Could not reopen in the container', { description: errorText(e) })
  } finally {
    useContainer.setState({ busy: false })
  }
}

export async function reopenLocally(): Promise<void> {
  if (!useContainer.getState().inside) return void toast('This window is not in a dev container.')
  await api().reopenLocal().catch((e) => toast('Could not reopen locally', { description: errorText(e) }))
}

/** Learns whether this folder has a dev container, and whether this window is in one. */
export function connectContainer(): () => void {
  void api().state().then((s) => useContainer.setState(s))
  return () => {}
}
