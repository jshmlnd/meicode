import { ResizableSplitPanels } from '@/components/resizable-split-panels'
import { useStore } from '../store'
import { EditorGroup } from './EditorGroup'

export function EditorArea() {
  const groups = useStore((s) => s.editor.groups)
  return (
    <main className="editors">
      <ResizableSplitPanels
        variant="gooey"
        className="h-full"
        panels={groups.map((g, i) => ({ id: g.id, label: `Editor group ${i + 1}`, min: 10, content: <EditorGroup group={g} /> }))}
      />
    </main>
  )
}
