/** Reads JSON the way VS Code writes it: with comments and commas at the end. */
export function parseJsonc(text: string): unknown {
  // Strings are matched too, so nothing inside them is taken for a comment.
  const string = /"(?:\\.|[^"\\])*"/.source
  const bare = text.replace(/^\uFEFF/, '').replace(new RegExp(`(${string})|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, 'g'), (_, kept?: string) => kept ?? ' ')
  return JSON.parse(bare.replace(new RegExp(`(${string})|,(?=\\s*[}\\]])`, 'g'), (_, kept?: string) => kept ?? ''))
}
