// Captured gait cycles on the mannequin: /refsheet.html?gait=run&view=rear
import { PerspectiveCamera, Quaternion, Scene, WebGLRenderer, type Bone } from 'three'
import { dress, loadFigure } from './figure.ts'
import data from './gaits.json'
import { buildWorld } from './world.ts'
const q = new URLSearchParams(location.search)
const rows = (q.get('gait') ?? 'run').split(','),
  view = q.get('view') ?? 'rear',
  n = Number(q.get('n') ?? 8)
const w = Math.floor(1560 / n),
  h = Math.floor(w * 1.6)
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setSize(w * n, h * rows.length)
renderer.setScissorTest(true)
renderer.shadowMap.enabled = true
document.body.append(renderer.domElement)
const scene = new Scene()
const { sun } = buildWorld(scene)
const { root, scene: fig } = await loadFigure()
dress(fig as never)
scene.add(root)
root.position.set(0, 0, 6)
const bones = data.bones.map((b) => fig.getObjectByName('QuickRigCharacter_' + b) as Bone)
const cam = new PerspectiveCamera(30, w / h, 0.1, 100)
sun.position.set(3, 12, 1)
sun.target.position.copy(root.position)
rows.forEach((name, row) => {
  const g = (data.gaits as unknown as Record<string, { hip: number[][]; q: number[][][] }>)[name]
  for (let i = 0; i < n; i++) {
    const f = Math.floor((i * g.q.length) / n)
    const globals = new Map<string, Quaternion>()
    bones.forEach((b, j) => {
      const t = new Quaternion().fromArray(g.q[f][j])
      const parent = globals.get(b.parent!.name) ?? new Quaternion()
      b.quaternion.copy(parent.clone().invert()).multiply(t)
      globals.set(b.name, t)
    })
    bones[0].position.fromArray(g.hip[f])
    const a = { rear: Math.PI, side: Math.PI / 2, front: 0 }[view] ?? 0
    cam.position.set(Math.sin(a) * 4.2, 1.3, 6 + Math.cos(a) * 4.2)
    cam.lookAt(0, 0.86, 6)
    renderer.setViewport(i * w, (rows.length - 1 - row) * h, w, h)
    renderer.setScissor(i * w, (rows.length - 1 - row) * h, w, h)
    renderer.render(scene, cam)
  }
  const d = document.createElement('div')
  d.textContent = name
  d.style.cssText = `position:absolute;left:5px;top:${row * h + 3}px;font:14px monospace`
  document.body.append(d)
})
