import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { MeicodeApi } from '../shared/api'

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

const on = (channel: string) => (cb: (...args: never[]) => void) => {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as never[]))
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.off(channel, listener)
}

const api: MeicodeApi = {
  window: {
    minimize: call('window:minimize'),
    toggleMaximize: call('window:toggleMaximize'),
    close: call('window:close'),
    isMaximized: call('window:isMaximized'),
    toggleFullScreen: call('window:toggleFullScreen'),
    toggleDevTools: call('window:toggleDevTools'),
    onMaximized: on('window:maximized'),
    edit: call('window:edit'),
    checkForUpdates: call('app:checkForUpdates'),
    updatesAtStart: call('app:updatesAtStart'),
    quit: call('app:quit')
  },
  workspace: {
    root: call('workspace:root'),
    openFolder: call('workspace:openFolder'),
    newWindow: call('workspace:newWindow'),
    newTerminalWindow: call('workspace:newTerminalWindow'),
    recent: call('workspace:recent'),
    open: call('workspace:open'),
    forget: call('workspace:forget'),
    reveal: call('workspace:reveal'),
    ask: call('workspace:ask')
  },
  settings: {
    get: call('settings:get'),
    readRaw: call('settings:readRaw'),
    writeRaw: call('settings:writeRaw'),
    set: call('settings:set'),
    onChange: on('settings:change')
  },
  fs: {
    read: call('fs:read'),
    mediaUrl: call('fs:mediaUrl'),
    write: call('fs:write'),
    saveAs: call('fs:saveAs'),
    readDir: call('fs:readDir'),
    createFile: call('fs:createFile'),
    createDir: call('fs:createDir'),
    rename: call('fs:rename'),
    trash: call('fs:trash'),
    onEvent: on('fs:event')
  },
  search: { text: call('search:text'), files: call('search:files'), replace: call('search:replace') },
  git: {
    status: call('git:status'),
    show: call('git:show'),
    stage: call('git:stage'),
    unstage: call('git:unstage'),
    writeIndex: call('git:writeIndex'),
    commit: call('git:commit'),
    cancel: call('git:cancel'),
    branches: call('git:branches'),
    checkout: call('git:checkout'),
    pull: call('git:pull'),
    push: call('git:push'),
    stash: call('git:stash'),
    blame: call('git:blame'),
    log: call('git:log')
  },
  notes: {
    list: call('notes:list'),
    add: call('notes:add'),
    setText: call('notes:setText'),
    setDone: call('notes:setDone'),
    move: call('notes:move'),
    remove: call('notes:remove'),
    clearDone: call('notes:clearDone'),
    read: call('notes:read'),
    write: call('notes:write'),
    openRepo: call('notes:openRepo'),
    onChange: on('notes:change')
  },
  workflow: {
    load: call('workflow:load'),
    start: call('workflow:start'),
    addBranches: call('workflow:addBranches'),
    finish: call('workflow:finish'),
    onRun: on('workflow:run')
  },
  ai: {
    providers: call('ai:providers'),
    setKey: call('ai:setKey'),
    fetch: call('ai:fetch'),
    abort: (id) => ipcRenderer.send('ai:abort', id),
    onChunk: on('ai:chunk'),
    onKeysChange: on('ai:keys')
  },
  agent: {
    begin: call('agent:begin'),
    checkpoints: call('agent:checkpoints'),
    changes: call('agent:changes'),
    original: call('agent:original'),
    revert: call('agent:revert'),
    restore: call('agent:restore'),
    read: call('agent:read'),
    resolve: call('agent:resolve'),
    write: call('agent:write'),
    edit: call('agent:edit'),
    remove: call('agent:remove'),
    command: call('agent:command'),
    allow: call('agent:allow'),
    allowed: call('agent:allowed'),
    forget: call('agent:forget'),
    run: call('agent:run'),
    stop: () => ipcRenderer.send('agent:stop')
  },
  skills: {
    list: call('skills:list'),
    setAlwaysOn: call('skills:setAlwaysOn'),
    reset: call('skills:reset'),
    search: call('skills:search'),
    look: call('skills:look'),
    install: call('skills:install'),
    remove: call('skills:remove'),
    logo: call('skills:logo'),
    load: call('skills:load'),
    file: call('skills:file')
  },
  extensions: {
    list: call('extensions:list'),
    search: call('extensions:search'),
    install: call('extensions:install'),
    remove: call('extensions:remove'),
    read: call('extensions:read'),
    images: call('extensions:images'),
    icon: call('extensions:icon'),
    onChange: on('extensions:change')
  },
  debug: {
    list: call('debug:list'),
    install: call('debug:install'),
    start: call('debug:start'),
    stop: call('debug:stop'),
    setBreakpoints: call('debug:setBreakpoints'),
    step: call('debug:step'),
    stack: call('debug:stack'),
    scopes: call('debug:scopes'),
    variables: call('debug:variables'),
    evaluate: call('debug:evaluate'),
    onEvent: on('debug:event')
  },
  lsp: {
    root: call('lsp:root'),
    trusted: call('lsp:trusted'),
    trust: call('lsp:trust'),
    onTrust: on('lsp:trust'),
    start: call('lsp:start'),
    send: (id, message) => ipcRenderer.send('lsp:send', id, message),
    stop: call('lsp:stop'),
    onMessage: on('lsp:message'),
    onExit: on('lsp:exit')
  },
  copilot: {
    start: call('copilot:start'),
    send: (message) => ipcRenderer.send('copilot:send', message),
    onMessage: on('copilot:message'),
    onExit: on('copilot:exit')
  },
  format: { with: call('format:with') },
  history: {
    list: call('history:list'),
    content: call('history:content'),
    restore: call('history:restore'),
    forget: call('history:forget'),
    clear: call('history:clear'),
    gone: call('history:gone'),
    onChange: on('history:change')
  },
  github: {
    state: call('github:state'),
    signIn: call('github:signIn'),
    cancelSignIn: () => ipcRenderer.send('github:cancelSignIn'),
    signOut: call('github:signOut'),
    onChange: on('github:change'),
    overview: call('github:overview'),
    repos: call('github:repos'),
    draftPull: call('github:draftPull'),
    createPull: call('github:createPull'),
    clone: call('github:clone'),
    cancelClone: () => ipcRenderer.send('github:cancelClone')
  },
  review: {
    choices: call('review:choices'),
    diff: call('review:diff'),
    show: call('review:show')
  },
  container: {
    state: call('container:state'),
    reopen: call('container:reopen'),
    reopenLocal: call('container:local')
  },
  pty: {
    create: call('pty:create'),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('pty:kill', id),
    busy: call('pty:busy'),
    onData: on('pty:data'),
    onExit: on('pty:exit')
  },
  output: { onAppend: on('output:append') }
}

contextBridge.exposeInMainWorld('meicode', api)
