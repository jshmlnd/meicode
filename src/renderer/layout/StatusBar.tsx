import { useStore } from '../store'

export function StatusBar() {
  const cursor = useStore((s) => s.cursor)
  return (
    <footer className="status-bar">
      {cursor && (
        <span className="push">
          Ln {cursor.line}, Col {cursor.column}
        </span>
      )}
    </footer>
  )
}
