import { useEffect, useState } from 'react'
import { errorText } from '../errors'
import { getModel } from './models'

/** The text of an open document, also while it is typed. */
export function useDocText(doc: string): { text?: string; error?: string } {
  const [state, setState] = useState<{ text?: string; error?: string }>({})

  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop = () => {}
    getModel(doc).then(
      (model) => {
        if (stale) return
        if (typeof model === 'string') return setState({ error: 'It is not text, or it is too large.' })
        // shortcut: the whole text is drawn again after each pause, move it to a worker if a huge file stutters
        const draw = () => !model.isDisposed() && setState({ text: model.getValue() })
        draw()
        const typing = model.onDidChangeContent(() => {
          clearTimeout(timer)
          timer = setTimeout(draw, 150)
        })
        stop = () => typing.dispose()
      },
      (e: unknown) => !stale && setState({ error: errorText(e) })
    )
    return () => {
      stale = true
      clearTimeout(timer)
      stop()
    }
  }, [doc])

  return state
}
