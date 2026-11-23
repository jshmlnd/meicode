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

export function languageForPath(path: string): string {
  const ext = /[^/]*\.([^./]+)$/.exec(path)?.[1]
  return (ext && byExtension.get(ext.toLowerCase())) || 'plaintext'
}
