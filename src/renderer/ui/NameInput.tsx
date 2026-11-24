import { useRef } from 'react'

/** `wholeName` selects all of it, not just the part before the extension. */
export function NameInput({ initial, wholeName, onDone }: { initial: string; wholeName?: boolean; onDone: (name: string) => void }) {
  const done = useRef(false)
  const dot = wholeName ? 0 : initial.lastIndexOf('.')
  const finish = (name: string) => {
    // Enter unmounts the input, which fires blur again.
    if (!done.current) onDone(name.trim())
    done.current = true
  }
  return (
    <input
      autoFocus
      aria-label="Name"
      className="name-input"
      defaultValue={initial}
      draggable
      onDragStart={(e) => e.stopPropagation()}
      onFocus={(e) => e.target.setSelectionRange(0, dot > 0 ? dot : initial.length)}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish('')
      }}
    />
  )
}
