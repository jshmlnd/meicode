/** Whether a server sent a range at all. */
const isPlace = (p: unknown) => {
  const { line, character } = (p ?? {}) as Record<string, unknown>
  return Number.isInteger(line) && Number.isInteger(character)
}
export const isRange = (r: unknown): boolean => {
  const { start, end } = (r ?? {}) as Record<string, unknown>
  return isPlace(start) && isPlace(end)
}
