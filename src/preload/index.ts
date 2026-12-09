import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { MeicodeApi } from '../shared/api'

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

const on = (channel: string) => (cb: (...args: never[]) => void) => {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as never[]))
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.off(channel, listener)
}

const api: MeicodeApi = {
  workspace: {
    root: call('workspace:root'),
    openFolder: call('workspace:openFolder'),
    newWindow: call('workspace:newWindow'),
    recent: call('workspace:recent'),
    open: call('workspace:open'),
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
    write: call('fs:write'),
    readDir: call('fs:readDir'),
    createFile: call('fs:createFile'),
    createDir: call('fs:createDir'),
    rename: call('fs:rename'),
    trash: call('fs:trash'),
    onEvent: on('fs:event')
  },
  search: { text: call('search:text'), files: call('search:files') },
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
    blame: call('git:blame')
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
    load: call('skills:load'),
    file: call('skills:file')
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
  format: { with: call('format:with') },
  extensions: {
    list: call('extensions:list'),
    search: call('extensions:search'),
    detail: call('extensions:detail'),
    install: call('extensions:install'),
    installFile: call('extensions:installFile'),
    uninstall: call('extensions:uninstall'),
    setEnabled: call('extensions:setEnabled'),
    updates: call('extensions:updates'),
    file: call('extensions:file'),
    picture: call('extensions:picture'),
    onChange: on('extensions:change')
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
  history: {
    list: call('history:list'),
    content: call('history:content'),
    restore: call('history:restore'),
    forget: call('history:forget'),
    clear: call('history:clear'),
    gone: call('history:gone'),
    onChange: on('history:change')
  },
  debug: {
    resolve: call('debug:resolve'),
    start: call('debug:start'),
    connect: call('debug:connect'),
    send: (session, message) => ipcRenderer.send('debug:send', session, message),
    stop: call('debug:stop'),
    terminal: call('debug:terminal'),
    onMessage: on('debug:message'),
    onEnd: on('debug:end'),
    onLog: on('debug:log')
  },
  container: {
    state: call('container:state'),
    reopen: call('container:reopen'),
    reopenLocal: call('container:local')
  },
  liveshare: {
    state: call('liveshare:state'),
    share: call('liveshare:share'),
    open: call('liveshare:open'),
    join: call('liveshare:join'),
    send: (message) => ipcRenderer.send('liveshare:send', message),
    stop: call('liveshare:stop'),
    check: call('liveshare:check'),
    onMessage: on('liveshare:message')
  },
  pty: {
    create: call('pty:create'),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('pty:kill', id),
    onData: on('pty:data'),
    onExit: on('pty:exit')
  },
  output: { onAppend: on('output:append') }
}

contextBridge.exposeInMainWorld('meicode', api)
