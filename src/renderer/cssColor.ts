/** A color from styles.css, for canvases and Monaco, which cannot read CSS variables. */
export const cssColor = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim()
