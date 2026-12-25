import { useEffect, useRef } from 'react'

/** `wholeName` selects all of it, not just the part before the extension. */
export function NameInput({ initial, wholeName, onDone }: { initial: string; wholeName?: boolean; onDone: (name: string) => void }) {
  const done = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const menuOpen = useRef(false)
  const returning = useRef(false)
  const dot = wholeName ? 0 : initial.lastIndexOf('.')
  useEffect(() => {
    const el = input.current!
    el.setSelectionRange(0, dot > 0 ? dot : initial.length)
    // The menu this was picked from pulls the focus back while it fades out, and once more when it is gone.
    const fading = () => document.querySelector('[role="menu"]') !== null
    menuOpen.current = fading()
    if (!menuOpen.current) return
    let gone = 0
    const timer = setInterval(() => {
      el.focus()
      if (fading() || ++gone < 3) return
      menuOpen.current = false
      clearInterval(timer)
    }, 20)
    return () => clearInterval(timer)
  }, [])
  const finish = (name: string) => {
    // Enter unmounts the input, which fires blur again.
    if (!done.current) onDone(name.trim())
    done.current = true
  }
  return (
    <input
      ref={input}
      autoFocus
      aria-label="Name"
      className="name-input"
      defaultValue={initial}
      draggable
      onDragStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!menuOpen.current) return finish(e.target.value)
        // Taken back at once, or a key pressed right now would go to what is behind the menu.
        if (returning.current) return
        returning.current = true
        e.target.focus()
        returning.current = false
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish('')
      }}
    />
  )
}
