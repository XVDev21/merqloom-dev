// DX-LIGHT header amendment F: the store header's selectors and pure geometry checks. No browser here; the browser spec copies these values.
export const selectors = {
  header: 'header:has(nav[aria-label="Store"])',
  band: 'header > div:first-child',
  rail: 'header > div:has(> nav)',
  featured: 'section[aria-label="Featured desk tray"]',
  help: 'a[href="/help"]',
  support: 'a[href="/store/support"]',
  inert: ['bell', 'facebook', 'instagram'].map(name => `svg[data-action-icon="${name}"]`),
}

const widths = [320, 390, 768, 850, 1000, 1100, 1280, 1440, 1920]
const themes = ['light', 'dark', 'system']

// The grid is every width by every theme; 200% text at the phone and desktop widths; the wide desktop is part of the grid.
export function headerMatrix() {
  const grid = widths.flatMap(width => themes.map(theme => ({ kind: 'grid', width, theme })))
  const text200 = [320, 1280].map(width => ({ kind: 'text200', width, theme: 'light' }))
  return [...grid, ...text200]
}

const near = (a, b) => Math.abs(a - b) < 0.5

export const edgeFlush = (box, viewport) => near(box.x, 0) && near(box.x + box.width, viewport)
export const topGapFree = box => near(box.y, 0)
// The gap from the full header box to the featured section: clamp(20px, 2.5vw, 32px), within half a pixel of rounding.
export const headerGapTarget = width => Math.min(Math.max(20, width * 0.025), 32)
export const headerGapOk = (gap, width) => Math.abs(gap - headerGapTarget(width)) <= 1.5
export const targetOk = box => box.width >= 44 && box.height >= 44
// An inert placeholder shows that it is coming soon, has no address, and cannot take focus.
export const inertOk = control => control.href === null && control.focusable === false && /coming soon/i.test(control.label)
