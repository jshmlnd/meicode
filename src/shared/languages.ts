// language name in the spec -> highlighter ids and the extensions they own
const LANGUAGES: [name: string, ids: Record<string, string>][] = [
  ['JavaScript', { javascript: 'js mjs cjs', jsx: 'jsx' }],
  ['TypeScript', { typescript: 'ts mts cts', tsx: 'tsx' }],
  ['PHP', { php: 'php phtml' }],
  ['Ruby', { ruby: 'rb rake gemspec' }],
  ['Python', { python: 'py pyw pyi' }],
  ['Java', { java: 'java' }],
  ['C#', { csharp: 'cs csx' }],
  ['Go', { go: 'go' }],
  ['C', { c: 'c h' }],
  ['C++', { cpp: 'cpp cc cxx hpp hh hxx' }],
  ['Rust', { rust: 'rs' }],
  ['Swift', { swift: 'swift' }],
  ['Kotlin', { kotlin: 'kt kts' }],
  ['Dart', { dart: 'dart' }],
  ['SQL', { sql: 'sql' }],
  ['R', { r: 'r' }],
  ['Julia', { julia: 'jl' }],
  ['HTML', { html: 'html htm' }],
  ['JSON', { json: 'json', jsonc: 'jsonc' }],
  ['Markdown', { markdown: 'md markdown' }],
  ['CSS', { css: 'css' }],
  ['Lua', { lua: 'lua' }],
  ['Bash', { shellscript: 'sh bash zsh bashrc bash_profile profile zshrc' }]
]

export const SPEC_LANGUAGES: readonly string[] = LANGUAGES.map(([name]) => name)
export const LANGUAGE_IDS: readonly string[] = LANGUAGES.flatMap(([, ids]) => Object.keys(ids))

const byExtension = new Map(
  LANGUAGES.flatMap(([, ids]) => Object.entries(ids)).flatMap(([id, exts]) =>
    exts.split(' ').map((ext) => [ext, id] as const)
  )
)

let extraNames = new Map<string, string>()
let extraExtensions = new Map<string, string>()

/** Languages from extensions; the first one to name a file type has it. */
export function setExtraLanguages(list: { id: string; extensions: string[]; filenames: string[] }[]): void {
  const map = (part: 'extensions' | 'filenames') =>
    new Map(list.flatMap((l) => l[part].map((name) => [name.toLowerCase(), l.id] as const)).reverse())
  extraNames = map('filenames')
  extraExtensions = map('extensions')
}

export function languageForPath(path: string): string {
  const ext = /[^/]*\.([^./]+)$/.exec(path)?.[1]
  const own = ext && byExtension.get(ext.toLowerCase())
  if (own) return own
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const extra = extraNames.get(name)
  if (extra) return extra
  // Longest extension first: 'd.x' before 'x'.
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const id = extraExtensions.get(name.slice(dot + 1))
    if (id) return id
  }
  return 'plaintext'
}
