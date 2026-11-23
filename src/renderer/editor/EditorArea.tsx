import { Fragment } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { useStore } from '../store'
import { EditorGroup } from './EditorGroup'

export function EditorArea() {
  const groups = useStore((s) => s.editor.groups)
  return (
    <main className="editors">
      <Group orientation="horizontal">
        {groups.map((g, i) => (
          <Fragment key={g.id}>
            {i > 0 && <Separator className="sash" />}
            <Panel id={g.id} minSize="120px">
              <EditorGroup group={g} />
            </Panel>
          </Fragment>
        ))}
      </Group>
    </main>
  )
}
