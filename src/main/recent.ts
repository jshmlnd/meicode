export function addRecent(list: string[], folder: string): string[] {
  // Windows paths are case-insensitive.
  return [folder, ...list.filter((f) => f.toLowerCase() !== folder.toLowerCase())].slice(0, 10)
}
