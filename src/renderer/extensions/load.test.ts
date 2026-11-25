// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../main/settings'

const fails = vi.fn(async () => {})
vi.mock('./bring', () => ({ showGrammars: () => fails(), showLanguages: async () => {}, showSnippets: async () => {} }))
vi.mock('../editor/models', () => ({ refreshLanguages: () => {} }))
// It would load the whole editor.
vi.mock('../palette/Palette', () => ({ pick: () => {} }))
vi.mock('../monaco/ready', () => ({ grammarsReady: Promise.resolve({}), setEditorTheme: async () => {} }))

test('something that fails does not keep later changes from being shown', async () => {
  const { useStore } = await import('../store')
  const { connectExtensions } = await import('./load')
  const uses = { themes: [{ label: 'Night', uiTheme: 'vs-dark', path: 'n.json' }], iconThemes: [], snippets: [], grammars: [], languages: [] }
  window.meicode = {
    extensions: {
      list: async () => [{ id: 'me.t', version: '1', name: 'T', description: '', uses, loaded: [], ignored: [], enabled: true }],
      file: async () => '{"colors":{"editor.background":"#000022"}}',
      onChange: () => () => {}
    }
  } as never
  fails.mockRejectedValue(new Error('It broke.'))
  useStore.setState({ settings: { ...DEFAULT_SETTINGS } })
  const stop = connectExtensions()
  await vi.waitFor(() => expect(useStore.getState().output['Extensions']).toContain('It broke.'))
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, 'workbench.colorTheme': 'Night' } })
  await vi.waitFor(() => expect(useStore.getState().theme?.colors).toEqual({ 'editor.background': '#000022' }))
  useStore.setState({ settings: { ...DEFAULT_SETTINGS } })
  await vi.waitFor(() => expect(useStore.getState().theme).toBeNull())
  stop()
})
