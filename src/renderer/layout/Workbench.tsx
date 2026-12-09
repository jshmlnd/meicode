import { useEffect, useRef } from 'react'
import { Group, Panel, type PanelImperativeHandle, Separator, useDefaultLayout } from 'react-resizable-panels'
import { EditorArea } from '../editor/EditorArea'
import { GitHubView } from '../github/GitHubView'
import { RunView } from '../debug/RunView'
import { Explorer } from '../explorer/Explorer'
import { ExtensionsView } from '../extensions/ExtensionsView'
import { RightBar } from '../notes/RightBar'
import { BottomPanel } from '../panel/Panel'
import { SearchView } from '../search/SearchView'
import { ScmView } from '../scm/ScmView'
import { useStore } from '../store'
import { ActivityBar } from './ActivityBar'
import { StatusBar } from './StatusBar'
import { Welcome } from './Welcome'

const TITLES = { explorer: 'Explorer', search: 'Search', scm: 'Source Control', extensions: 'Extensions', github: 'GitHub', debug: 'Run and Debug' }

export function Workbench() {
  const root = useStore((s) => s.root)
  const sideView = useStore((s) => s.sideView)
  const panelOpen = useStore((s) => s.panelOpen)
  const side = useCollapse(sideView !== null)
  const rightOpen = useStore((s) => s.rightOpen)
  const bottom = useCollapse(panelOpen)
  const right = useCollapse(rightOpen)
  const columns = useDefaultLayout({ id: 'columns-2', onlySaveAfterUserInteractions: true })
  const rows = useDefaultLayout({ id: 'rows', onlySaveAfterUserInteractions: true })

  return (
    <div className="workbench">
      <div className="main-row">
        <ActivityBar />
        <Group orientation="horizontal" {...columns}>
          <Panel
            id="side"
            panelRef={side}
            collapsible
            defaultSize="240px"
            minSize="170px"
            groupResizeBehavior="preserve-pixel-size"
            onResize={({ inPixels }) => {
              const s = useStore.getState()
              if (inPixels === 0 && s.sideView) s.toggleSideBar()
              if (inPixels > 0 && !s.sideView) s.toggleSideBar()
            }}
          >
            <aside className="side-bar column" aria-label={sideView ? TITLES[sideView] : undefined}>
              <h2>{sideView && TITLES[sideView]}</h2>
              {root ? (
                // Hidden, not unmounted, so each view keeps its state.
                <>
                  <div className="column" hidden={sideView !== 'explorer'}>
                    <Explorer />
                  </div>
                  <div className="column" hidden={sideView !== 'search'}>
                    <SearchView />
                  </div>
                  <div className="column" hidden={sideView !== 'scm'}>
                    <ScmView />
                  </div>
                  <div className="column" hidden={sideView !== 'debug'}>
                    <RunView />
                  </div>
                </>
              ) : (
                sideView !== 'extensions' && sideView !== 'github' && <Welcome />
              )}
              <div className="column" hidden={sideView !== 'extensions'}>
                <ExtensionsView />
              </div>
              <div className="column" hidden={sideView !== 'github'}>
                <GitHubView />
              </div>
            </aside>
          </Panel>
          <Separator className="sash" />
          <Panel id="center" minSize="200px">
            <Group orientation="vertical" {...rows}>
              <Panel id="editors" minSize="100px">
                <EditorArea />
              </Panel>
              <Separator className="sash" />
              <Panel
                id="bottom"
                panelRef={bottom}
                collapsible
                defaultSize="260px"
                minSize="80px"
                groupResizeBehavior="preserve-pixel-size"
                onResize={({ inPixels }) => useStore.getState().setPanelOpen(inPixels > 0)}
              >
                <BottomPanel />
              </Panel>
            </Group>
          </Panel>
          <Separator className="sash" />
          <Panel
            id="right"
            panelRef={right}
            collapsible
            defaultSize="280px"
            minSize="200px"
            groupResizeBehavior="preserve-pixel-size"
            onResize={({ inPixels }) => useStore.getState().setRightOpen(inPixels > 0)}
          >
            <RightBar />
          </Panel>
        </Group>
      </div>
      <StatusBar />
    </div>
  )
}

/** Collapsing instead of unmounting keeps terminals and scroll positions alive while hidden. */
function useCollapse(open: boolean) {
  const ref = useRef<PanelImperativeHandle>(null)
  useEffect(() => {
    if (open) ref.current?.expand()
    else ref.current?.collapse()
  }, [open])
  return ref
}
