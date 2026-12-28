import { useEffect, useRef, useState } from 'react'
import { Group, Panel, type PanelImperativeHandle, Separator, useDefaultLayout } from 'react-resizable-panels'
import { Scrollbar } from '@/components/scrollbar'
import { Skills } from '../agent/Skills'
import { DebugView } from '../debug/DebugView'
import { EditorArea } from '../editor/EditorArea'
import { Explorer } from '../explorer/Explorer'
import { GitHubView } from '../github/GitHubView'
import { RightBar } from '../notes/RightBar'
import { BottomPanel } from '../panel/Panel'
import { SearchView } from '../search/SearchView'
import { ScmView } from '../scm/ScmView'
import { Extensions } from '../settings/Extensions'
import { useStore } from '../store'
import { ActivityBar } from './ActivityBar'
import { TitleBar } from './TitleBar'
import { StatusBar } from './StatusBar'
import { Welcome } from './Welcome'

const TITLES = { explorer: 'Explorer', search: 'Search', scm: 'Source Control', debug: 'Run and Debug', github: 'GitHub', skills: 'Skills', extensions: 'Extensions' }

export function Workbench() {
  const root = useStore((s) => s.root)
  const settings = useStore((s) => s.settings)
  const sideView = useStore((s) => s.sideView)
  // Its store asks skills.sh as soon as it is there, so not before someone opens it.
  const [skillsSeen, setSkillsSeen] = useState(false)
  if (sideView === 'skills' && !skillsSeen) setSkillsSeen(true)
  const panelOpen = useStore((s) => s.panelOpen)
  const side = useCollapse(sideView !== null)
  const rightOpen = useStore((s) => s.rightOpen)
  const bottom = useCollapse(panelOpen)
  const right = useCollapse(rightOpen)
  const columns = useDefaultLayout({ id: 'columns-2', onlySaveAfterUserInteractions: true })
  const rows = useDefaultLayout({ id: 'rows', onlySaveAfterUserInteractions: true })

  return (
    <div className="workbench">
      <TitleBar />
      <div className="main-row">
        <ActivityBar />
        <Group orientation="horizontal" {...columns}>
          <Panel
            id="side"
            panelRef={side}
            collapsible
            defaultSize="280px"
            minSize="170px"
            groupResizeBehavior="preserve-pixel-size"
            onResize={({ inPixels }) => {
              const s = useStore.getState()
              if (inPixels === 0 && s.sideView) s.toggleSideBar()
              if (inPixels > 0 && !s.sideView) s.toggleSideBar()
            }}
          >
            <aside className="side-bar column" inert={sideView === null} aria-label={sideView ? TITLES[sideView] : undefined}>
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
                    <DebugView />
                  </div>
                </>
              ) : (
                sideView !== 'github' && sideView !== 'skills' && sideView !== 'extensions' && <Welcome />
              )}
              <div className="column" hidden={sideView !== 'github'}>
                <GitHubView />
              </div>
              <div className="column" hidden={sideView !== 'skills'}>
                <Scrollbar autoHide label="Skills" className="fill">
                  {skillsSeen && <Skills />}
                </Scrollbar>
              </div>
              <div className="column" hidden={sideView !== 'extensions'}>
                <Scrollbar autoHide label="Extensions" className="fill">
                  <div className="settings px-3 pb-3">{settings && <Extensions settings={settings} />}</div>
                </Scrollbar>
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
            defaultSize="340px"
            minSize="240px"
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
