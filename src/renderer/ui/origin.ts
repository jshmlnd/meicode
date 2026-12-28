/** Keeps the place of the last press or key in --from-x and --from-y, which dialogs grow out of. */
export function trackOrigin(): () => void {
  const from = (x: number, y: number) => {
    const { style } = document.documentElement
    style.setProperty('--from-x', `${Math.round(x)}px`)
    style.setProperty('--from-y', `${Math.round(y)}px`)
  }
  const onPointer = (e: PointerEvent) => from(e.clientX, e.clientY)
  const onKey = (e: KeyboardEvent) => {
    if (!(e.target instanceof Element) || e.target === document.body) return
    const { left, top, width, height } = e.target.getBoundingClientRect()
    from(left + width / 2, top + height / 2)
  }
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('keydown', onKey, true)
  }
}
