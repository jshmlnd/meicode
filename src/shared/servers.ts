export type ServerId = 'typescript' | 'python' | 'html' | 'css' | 'json' | 'eslint' | 'tailwind'

export interface ServerInfo {
  id: ServerId
  name: string
  languages: string[]
  /** The first one found is used. */
  commands: string[]
  args: string[]
  install: string
  /** Comes with Meicode, for when neither the repo nor the computer has one. A file of vscode-langservers-extracted. */
  builtIn?: string
  /** Not started in a repo without it. */
  needs?: string
  initializationOptions?: object
  /** By section; '' answers a request without one. */
  settings: Record<string, unknown>
}

const JS = ['javascript', 'jsx', 'typescript', 'tsx']
const STDIO = ['--stdio']
const WEB = 'npm install -g vscode-langservers-extracted'
const web = { args: STDIO, install: WEB, initializationOptions: { provideFormatter: true } }

/** Another language is one more row. */
export const SERVERS: readonly ServerInfo[] = [
  {
    id: 'typescript', name: 'TypeScript', languages: JS, commands: ['tsc'], args: ['--lsp', '--stdio'],
    install: 'npm install -g typescript', settings: {}
  },
  {
    id: 'python', name: 'Python', languages: ['python'], commands: ['basedpyright-langserver', 'pyright-langserver'], args: STDIO,
    install: 'npm install -g basedpyright', settings: {}
  },
  { id: 'html', name: 'HTML', languages: ['html'], commands: ['vscode-html-language-server'], ...web, builtIn: 'html-language-server/node/htmlServerMain.js', settings: {} },
  {
    id: 'css', name: 'CSS', languages: ['css'], commands: ['vscode-css-language-server'], ...web,
    builtIn: 'css-language-server/node/cssServerMain.js',
    // Tailwind and PostCSS bring rules of their own.
    settings: { css: { validate: true, lint: { unknownAtRules: 'ignore' } } }
  },
  {
    id: 'json', name: 'JSON', languages: ['json', 'jsonc'], commands: ['vscode-json-language-server'], ...web,
    builtIn: 'json-language-server/node/jsonServerMain.js',
    // Nothing is fetched because a file names an address.
    initializationOptions: { provideFormatter: true, handledSchemaProtocols: [] },
    settings: { json: { validate: { enable: true } } }
  },
  {
    id: 'eslint', name: 'ESLint', languages: JS, commands: ['vscode-eslint-language-server'], args: STDIO, install: WEB,
    builtIn: 'eslint-language-server/eslintServer.js', needs: 'node_modules/eslint',
    settings: {
      '': {
        validate: 'on', run: 'onType', workingDirectory: { mode: 'auto' }, nodePath: null, useFlatConfig: true, experimental: {},
        options: {}, rulesCustomizations: [], problems: { shortenToSingleLine: false }, quiet: false, onIgnoredFiles: 'off',
        format: false, codeActionOnSave: { enable: false, mode: 'all' },
        codeAction: { disableRuleComment: { enable: true, location: 'separateLine' }, showDocumentation: { enable: true } }
      }
    }
  },
  {
    id: 'tailwind', name: 'Tailwind CSS', languages: ['html', 'css', ...JS], commands: ['tailwindcss-language-server'], args: STDIO,
    install: 'npm install -g @tailwindcss/language-server', needs: 'node_modules/tailwindcss',
    settings: { tailwindCSS: {}, editor: { tabSize: 2 } }
  }
]

export const serversFor = (language: string): ServerInfo[] => SERVERS.filter((s) => s.languages.includes(language))

const LSP_NAMES: Record<string, string> = { jsx: 'javascriptreact', tsx: 'typescriptreact' }
export const lspLanguage = (language: string): string => LSP_NAMES[language] ?? language

// The names these tools look for: ESLint, Prettier's config searcher, Tailwind's glob, PostCSS, Babel, package managers, Pyright.
const RUN_NAMES = [
  /^(eslint|postcss|prettier|babel)\.config\.[^.]+$/i,
  /^tailwind(\.[^.]+)*\.[cm]?[jt]s$/i,
  /^\.(eslintrc|postcssrc|prettierrc|babelrc|yarnrc|pnpmfile)(\.[^.]+)?$/i,
  /^\.pnp\../i,
  /^(package\.(json|yaml)|pyproject\.toml|pyrightconfig\.json|\.npmrc)$/i
]
const RUN_FOLDERS = /^(node_modules|\.?venv|\.yarn)$/i
/** Tailwind's way to load code from a style sheet, which can be imported under any name. */
const LOADS = /@(plugin|config)\b\s*(\/\*.*?\*\/\s*)*["']/is

/**
 * Whether changing this file can make a language tool run other code. What such a file imports is not known here, and is
 * ordinary code of the project, like its tests.
 */
export function runsCode(path: string, text: string): boolean {
  // Windows ignores dots and spaces at the end of a name.
  const parts = path.split(/[\\/]/).map((p) => p.replace(/[. ]+$/, ''))
  const name = parts.at(-1)!
  if (RUN_NAMES.some((r) => r.test(name)) || parts.slice(0, -1).some((p) => RUN_FOLDERS.test(p))) return true
  return LOADS.test(text)
}
