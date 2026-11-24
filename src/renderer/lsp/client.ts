import type { CancellationToken, editor } from 'monaco-editor/editor/editor.api'
import type {
  Diagnostic, DocumentDiagnosticReport, InitializeResult, ServerCapabilities, TextDocumentSyncOptions, WorkspaceEdit
} from 'vscode-languageserver-protocol'
import type { FsEvent } from '../../shared/api'
import { languageForPath } from '../../shared/languages'
import { lspLanguage, type ServerInfo } from '../../shared/servers'
import { type DocEvent, onDocEvent, openDocs } from '../editor/models'
import { fromRange } from './convert'
import { clearProblems, setProblems, showMarkers, useProblems } from './problems'
import { isRange } from './ranges'
import { Rpc } from './rpc'
import { docAt } from './docAt'
import { toUri } from './uri'

const LF = 1 // monaco EndOfLinePreference.LF
const PULL_DELAY = 400
const CHANGE = { add: 1, change: 2, unlink: 3 }

export interface ClientHooks {
  send(message: unknown): void
  applyEdit(edit: WorkspaceEdit): Promise<boolean>
  showMessage(text: string): void
  log(text: string): void
}

const lf = (text: string) => text.replaceAll('\r\n', '\n')

/** One running language server. */
export class Client {
  capabilities: ServerCapabilities | null = null
  private rpc: Rpc
  private pulls = new Map<string, ReturnType<typeof setTimeout>>()
  private stopDocs: () => void
  private disposed = false

  constructor(
    readonly info: ServerInfo,
    private root: string,
    private hooks: ClientHooks
  ) {
    this.rpc = new Rpc(hooks.send, {
      request: (method, params) => this.answer(method, params),
      notify: (method, params) => this.hear(method, params)
    })
    this.stopDocs = onDocEvent((e) => this.capabilities && this.handles(e.doc) && this.follow(e))
    void this.initialize()
  }

  receive = (message: unknown): void => this.rpc.receive(message)

  /** Notes, settings and anything else that is not a file of the folder stay here. */
  handles = (doc: string): boolean => !doc.startsWith(':') && this.info.languages.includes(languageForPath(doc))

  uri = (doc: string): string => toUri(this.root, doc)
  path = (uri: string): string | null => docAt(this.root, uri)

  private get folder() {
    return { uri: toUri(this.root, ''), name: this.root.slice(this.root.lastIndexOf('\\') + 1) || this.root }
  }

  private async initialize(): Promise<void> {
    let result: InitializeResult | null
    try {
      result = await this.rpc.request<InitializeResult>('initialize', {
        processId: null,
        rootUri: this.folder.uri,
        rootPath: this.root,
        workspaceFolders: [this.folder],
        initializationOptions: this.info.initializationOptions,
        capabilities: CAPABILITIES
      })
    } catch (e) {
      return this.disposed ? undefined : this.hooks.log(`${this.info.name}: ${(e as Error).message}`)
    }
    if (!result || this.disposed) return
    this.rpc.notify('initialized', {})
    this.rpc.notify('workspace/didChangeConfiguration', { settings: this.info.settings })
    this.capabilities = result.capabilities ?? {}
    for (const d of openDocs()) if (this.handles(d.doc)) this.follow({ type: 'open', ...d })
    this.onReady?.()
  }
  onReady?: () => void

  private follow({ type, doc, model, changes }: DocEvent): void {
    const uri = this.uri(doc)
    const version = model.getVersionId()
    if (type === 'open') {
      const textDocument = { uri, languageId: lspLanguage(languageForPath(doc)), version, text: model.getValue(LF) }
      this.rpc.notify('textDocument/didOpen', { textDocument })
      showMarkers(this.info.id, model, useProblems.getState()[this.info.id]?.[doc] ?? [])
      this.pullSoon(doc)
    } else if (type === 'change') {
      const sync = this.capabilities!.textDocumentSync
      const kind = typeof sync === 'object' ? ((sync as TextDocumentSyncOptions).change ?? 0) : (sync ?? 0)
      const contentChanges =
        kind === 2
          ? changes!.map((c) => ({ range: fromRange(c.range), text: lf(c.text) }))
          : [{ text: model.getValue(LF) }]
      if (kind) this.rpc.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges })
      this.pullSoon(doc)
    } else if (type === 'save') {
      this.rpc.notify('textDocument/didSave', { textDocument: { uri } })
      if (this.capabilities!.diagnosticProvider?.interFileDependencies) this.pullAll()
    } else {
      clearTimeout(this.pulls.get(doc))
      this.pulls.delete(doc)
      this.rpc.notify('textDocument/didClose', { textDocument: { uri } })
      showMarkers(this.info.id, model, [])
      if (this.capabilities!.diagnosticProvider) setProblems(this.info.id, doc, [])
    }
  }

  private pullSoon(doc: string): void {
    if (!this.capabilities?.diagnosticProvider) return
    clearTimeout(this.pulls.get(doc))
    this.pulls.set(doc, setTimeout(() => void this.pull(doc), PULL_DELAY))
  }

  private pullAll(): void {
    for (const { doc } of openDocs()) if (this.handles(doc)) this.pullSoon(doc)
  }

  private async pull(doc: string): Promise<void> {
    const model = this.model(doc)
    const version = model?.getVersionId()
    const report = await this.request<DocumentDiagnosticReport>('textDocument/diagnostic', {
      textDocument: { uri: this.uri(doc) },
      identifier: this.capabilities?.diagnosticProvider?.identifier
    })
    // Typed meanwhile: it has been asked again.
    if (!report || !model || this.model(doc) !== model || model.getVersionId() !== version) return
    if (report.kind === 'full') setProblems(this.info.id, doc, sound(report.items))
    for (const [uri, related] of Object.entries(report.relatedDocuments ?? {})) {
      if (related.kind === 'full') this.found(uri, related.items)
    }
  }

  private model = (doc: string): editor.ITextModel | undefined => openDocs().find((d) => d.doc === doc)?.model

  private found(uri: string, diagnostics: unknown): void {
    const path = this.path(uri)
    if (path) setProblems(this.info.id, path, sound(diagnostics))
  }

  private hear(method: string, params: unknown): void {
    if (method === 'textDocument/publishDiagnostics') {
      const { uri, diagnostics } = params as { uri: string; diagnostics: unknown }
      this.found(uri, diagnostics)
    } else if (method === 'window/showMessage' || method === 'window/logMessage') {
      const { type, message } = params as { type: number; message: string }
      if (type === 1 && method === 'window/showMessage') this.hooks.showMessage(message)
      else this.hooks.log(`${this.info.name}: ${message}`)
    }
  }

  private async answer(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'workspace/configuration':
        return (params as { items: { section?: string }[] }).items.map((i) => this.info.settings[i.section ?? ''] ?? null)
      case 'workspace/workspaceFolders':
        return [this.folder]
      case 'workspace/applyEdit':
        return { applied: await this.hooks.applyEdit((params as { edit: WorkspaceEdit }).edit) }
      case 'vscode/content': {
        // A schema. Only from the folder: an address in a file must not make meicode call anyone.
        const path = this.path(String([params].flat()[0]))
        const content = path ? await window.meicode.fs.read(path).catch(() => null) : null
        return content?.kind === 'text' ? content.text : '{}'
      }
      case 'workspace/diagnostic/refresh':
        this.pullAll()
        return null
      case 'eslint/confirmESLintExecution':
        return 4 // Approved: the owner trusts this repo.
      case 'eslint/noConfig':
      case 'eslint/noLibrary':
      case 'eslint/openDoc':
      case 'eslint/probeFailed':
        return {}
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/workDoneProgress/create':
      case 'window/showMessageRequest':
        return null
    }
    if (/^workspace\/\w+\/refresh$/.test(method)) return null
    throw Object.assign(new Error(`Unknown method ${method}`), { code: -32601 })
  }

  /** Null whenever there is no answer; why is in Output. */
  async request<T>(method: string, params: object, token?: CancellationToken): Promise<T | null> {
    if (!this.capabilities) return null
    try {
      return await this.rpc.request<T>(method, params, token)
    } catch (e) {
      if (!this.disposed) this.hooks.log(`${this.info.name}: ${method} failed. ${(e as Error).message}`)
      return null
    }
  }

  filesChanged(events: FsEvent[]): void {
    const changes = events
      .filter(({ path }) => path && !/(^|\/)(\.git|node_modules)(\/|$)/.test(path))
      .map(({ type, path }) => ({ uri: this.uri(path), type: CHANGE[type] }))
    if (this.capabilities && changes.length > 0) this.rpc.notify('workspace/didChangeWatchedFiles', { changes })
  }

  dispose(): void {
    this.disposed = true
    this.capabilities = null
    this.stopDocs()
    for (const timer of this.pulls.values()) clearTimeout(timer)
    this.rpc.close('The language server ended.')
    clearProblems(this.info.id)
  }
}

/** Only what can be shown; a server that answers nonsense must not break the window. */
function sound(diagnostics: unknown): Diagnostic[] {
  if (!Array.isArray(diagnostics)) return []
  return diagnostics.flatMap((d: Record<string, unknown> | null) => {
    if (!isRange(d?.['range']) || typeof d?.['message'] !== 'string') return []
    const clean: Record<string, unknown> = { ...d }
    const isText = (x: unknown) => typeof x === 'string'
    if (![1, 2, 3, 4].includes(clean['severity'] as number)) delete clean['severity']
    if (!isText(clean['source'])) delete clean['source']
    if (!isText(clean['code']) && typeof clean['code'] !== 'number') delete clean['code']
    if (!Array.isArray(clean['tags'])) delete clean['tags']
    return [clean as unknown as Diagnostic]
  })
}

const KINDS = (n: number) => ({ valueSet: Array.from({ length: n }, (_, i) => i + 1) })

const CAPABILITIES = {
  workspace: {
    configuration: true,
    workspaceFolders: true,
    applyEdit: true,
    didChangeConfiguration: {},
    didChangeWatchedFiles: {},
    workspaceEdit: { documentChanges: true },
    diagnostics: { refreshSupport: true }
  },
  textDocument: {
    synchronization: { didSave: true },
    publishDiagnostics: { tagSupport: KINDS(2), dataSupport: true, codeDescriptionSupport: true },
    diagnostic: { relatedDocumentSupport: true },
    completion: {
      contextSupport: true,
      completionItem: {
        snippetSupport: true,
        commitCharactersSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        deprecatedSupport: true,
        preselectSupport: true,
        insertReplaceSupport: true,
        labelDetailsSupport: true,
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] }
      },
      completionItemKind: KINDS(25),
      completionList: { itemDefaults: ['commitCharacters', 'editRange', 'insertTextFormat', 'data'] }
    },
    hover: { contentFormat: ['markdown', 'plaintext'] },
    signatureHelp: {
      signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true },
      contextSupport: true
    },
    definition: { linkSupport: true },
    references: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true, symbolKind: KINDS(26) },
    codeAction: {
      codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'source', 'source.organizeImports'] } },
      isPreferredSupport: true,
      disabledSupport: true,
      dataSupport: true,
      resolveSupport: { properties: ['edit', 'command'] }
    },
    rename: { prepareSupport: true },
    formatting: {}
  },
  window: { workDoneProgress: false, showMessage: {} },
  general: { positionEncodings: ['utf-16'] }
}
