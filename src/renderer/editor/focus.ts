/** Tells, while something loads, whether the user has moved the keyboard elsewhere since this was called. */
export function watchFocus(): { movedOn: () => boolean; stop: () => void } {
  const from = document.activeElement
  // A closing menu or dialog moves the focus too, but nobody asked it to.
  const acted = new AbortController()
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, () => acted.abort(), { capture: true, signal: acted.signal })
  }
  return {
    movedOn: () => acted.signal.aborted && document.activeElement !== from && document.activeElement !== document.body,
    stop: () => acted.abort()
  }
}
