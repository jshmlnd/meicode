/** Windows paths are case-insensitive. */
export const removeRecent = (list: string[], folder: string): string[] => list.filter((f) => f.toLowerCase() !== folder.toLowerCase())

export function addRecent(list: string[], folder: string): string[] {
  return [folder, ...removeRecent(list, folder)].slice(0, 10)
}
