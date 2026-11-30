import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export async function mountViewer(host, onLost) {
  const renderer = new THREE.WebGLRenderer({antialias:true, alpha:true})
  const canvas = renderer.domElement
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Interactive tray model. Use arrow keys to rotate or tilt.')
  canvas.setAttribute('role', 'img')
  canvas.addEventListener('webglcontextlost', onLost)
  host.appendChild(canvas)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#bdbab5')
  const camera = new THREE.PerspectiveCamera(35, 1, .01, 10)
  camera.position.set(.32, .30, .40)
  const controls = new OrbitControls(camera, canvas)
  controls.target.set(0,.01,0)
  controls.enableDamping = false
  controls.enablePan = false
  controls.minDistance = .25
  controls.maxDistance = 1.4
  controls.update()
  controls.saveState()
  scene.add(new THREE.HemisphereLight(0xffffff, 0x756758, 2))
  const key = new THREE.DirectionalLight(0xffffff, 2.4)
  key.position.set(-.5,1,-.7)
  scene.add(key)
  let model
  let materials = []
  const render = () => renderer.render(scene, camera)
  const resize = () => {
    const {width,height} = host.getBoundingClientRect()
    if (!width || !height) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(width,height,false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    render()
  }
  const observer = new ResizeObserver(resize)
  const toY = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0,1,0))
  const move = direction => {
    const spherical = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target).applyQuaternion(toY))
    if (direction === 'left') spherical.theta -= .22
    if (direction === 'right') spherical.theta += .22
    if (direction === 'up') spherical.phi = Math.max(.2, spherical.phi - .18)
    if (direction === 'down') spherical.phi = Math.min(Math.PI - .2, spherical.phi + .18)
    camera.position.copy(new THREE.Vector3().setFromSpherical(spherical).applyQuaternion(toY.clone().invert()).add(controls.target))
    controls.update()
    render()
  }
  const onKey = event => {
    const direction = {ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[event.key]
    if (direction) { event.preventDefault(); move(direction) }
    if (event.key === 'Home') { event.preventDefault(); controls.reset(); render() }
  }
  canvas.addEventListener('keydown', onKey)
  controls.addEventListener('change', render)
  function dispose() {
    observer.disconnect()
    controls.removeEventListener('change', render)
    controls.dispose()
    canvas.removeEventListener('keydown', onKey)
    canvas.removeEventListener('webglcontextlost', onLost)
    if (model) model.traverse(object => { if (object.isMesh) object.geometry.dispose() })
    for (const material of materials) material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }
  try {
    const modelUrl = new URL('./desk-tray.glb', import.meta.url)
    const response = await fetch(modelUrl, {signal:AbortSignal.timeout(10000)})
    if (!response.ok) throw new Error('Model unavailable')
    const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), new URL('.', modelUrl).href)
    model = gltf.scene
    materials = await Promise.all([gltf.parser.getDependency('material',0), gltf.parser.getDependency('material',1)])
    scene.add(model)
    observer.observe(host)
    resize()
    return {
      setFinish(finish) { model.traverse(object => { if (object.isMesh) object.material = materials[finish === 'walnut' ? 1 : 0] }); render() },
      move,
      reset() { controls.reset(); render() },
      dispose,
    }
  } catch (error) { dispose(); throw error }
}
