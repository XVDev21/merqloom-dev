const stage = document.querySelector('#stage')
const status = document.querySelector('#status')
const button = document.querySelector('#activate')
const cameraControls = document.querySelector('#camera-controls')
const instructions = document.querySelector('#instructions')
let viewer
let loading = false
let generation = 0

function showPoster() {
  stage.classList.remove('active')
  cameraControls.hidden = true
  instructions.hidden = true
  button.hidden = false
}
for (const input of document.querySelectorAll('input[name="finish"]')) {
  input.addEventListener('change', () => viewer?.setFinish(input.value))
}
export async function activate() {
  if (loading) return
  loading = true
  const request = ++generation
  try {
    const { mountViewer } = await import('./viewer.bundle.js')
    const next = await mountViewer(stage, () => {
      const restoreFocus = stage.contains(document.activeElement) || cameraControls.contains(document.activeElement)
      generation++
      viewer?.dispose()
      viewer = undefined
      showPoster()
      status.textContent = button.dataset.fallback ?? '3D view unavailable. Use the static angles below.'
      if (restoreFocus) button.focus()
    })
    if (request !== generation) { next.dispose(); return }
    viewer = next
    viewer.setFinish(document.querySelector('input[name="finish"]:checked').value)
    stage.classList.add('active')
    button.hidden = true
    cameraControls.hidden = false
    instructions.hidden = false
    status.textContent = '3D view ready.'
    document.querySelector('[data-move="left"]').focus({preventScroll:true})
  } catch {
    showPoster()
    status.textContent = button.dataset.fallback ?? '3D view unavailable. Use the static angles below.'
  } finally { loading = false; button.removeAttribute('aria-disabled') }
}
for (const control of document.querySelectorAll('[data-move]')) control.addEventListener('click', () => viewer?.move(control.dataset.move))
document.querySelector('#reset').addEventListener('click', () => viewer?.reset())
document.querySelector('#close').addEventListener('click', () => {
  generation++
  viewer?.dispose()
  viewer = undefined
  showPoster()
  status.textContent = '3D view closed.'
  button.focus()
})
window.addEventListener('pagehide', () => {
  generation++
  viewer?.dispose()
  viewer = undefined
  showPoster()
})
