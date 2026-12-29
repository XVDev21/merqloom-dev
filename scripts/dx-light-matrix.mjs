// DX-LIGHT visual QA, offline: the cases the gallery renders. Lane Q. Pure data, no browser.
// Grid: five widths by three themes. Text: 200% root text at 320 and 1280. Motion: one reduced-motion pass.
export const widths = [320, 390, 768, 1280, 1440]
export const themes = ['light', 'dark', 'system']

export function matrix() {
  const grid = widths.flatMap(width => themes.map(theme => ({ kind: 'grid', width, theme })))
  const text200 = [320, 1280].map(width => ({ kind: 'text200', width, theme: 'light' }))
  const motion = [{ kind: 'reduced-motion', width: 1280, theme: 'light' }]
  // Header wrapping between 850 and 1100 px, where the navigation icons sit beside the links.
  const header = [850, 1000, 1100].map(width => ({ kind: 'header', width, theme: 'light' }))
  return [...grid, ...text200, ...motion, ...header]
}
