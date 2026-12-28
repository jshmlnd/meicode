import { flushSync } from 'react-dom'

let latest: ViewTransition | undefined

/** Changes the layout and lets the parts of the window glide to their new places. The change itself happens at once, so nothing is laid out twice. */
export function morph(change: () => void): void {
  const root = document.documentElement
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return change()
  root.dataset['morph'] = ''
  const transition = (latest = document.startViewTransition(() => flushSync(change)))
  // Rejects when a newer one takes over.
  transition.ready.catch(() => {})
  void transition.finished.finally(() => {
    if (latest === transition) delete root.dataset['morph']
  })
}
