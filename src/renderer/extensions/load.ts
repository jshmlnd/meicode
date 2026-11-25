import { errorText } from '../errors'
import { useStore } from '../store'

async function refresh(): Promise<void> {
  try {
    useStore.setState({ extensions: await window.meicode.extensions.list(), extensionsError: null })
  } catch (e) {
    useStore.setState({ extensions: [], extensionsError: errorText(e) })
  }
}

export function connectExtensions(): () => void {
  void refresh()
  return window.meicode.extensions.onChange(() => void refresh())
}
