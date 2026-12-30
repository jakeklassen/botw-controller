// Renders a take as a contact sheet: /sheet.html?take=reverse&from=1.1&to=1.8&n=12&view=side
import { PerspectiveCamera, Scene, WebGLRenderer, PCFShadowMap } from 'three'
import { createAnimator } from './animator.ts'
import { advance, defaults } from './controller.ts'
import { dress, loadFigure } from './figure.ts'
import { begin, inputAt, takes } from './takes.ts'
import { buildWorld } from './world.ts'

const q = new URLSearchParams(location.search)
const take = takes[q.get('take') ?? 'run']
const from = Number(q.get('from') ?? 0),
  to = Number(q.get('to') ?? take.seconds),
  n = Number(q.get('n') ?? 12),
  cols = Number(q.get('cols') ?? 6),
  view = q.get('view') ?? 'side',
  dist = Number(q.get('dist') ?? 3.6)
const w = Math.floor(1560 / cols),
  h = Math.floor(w * 1.12)
const rows = Math.ceil(n / cols)
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setSize(w * cols, h * rows)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = PCFShadowMap
renderer.setScissorTest(true)
document.body.append(renderer.domElement)
const label = (text: string, x: number, y: number) => {
  const d = document.createElement('div')
  d.textContent = text
  d.style.cssText = `position:absolute;left:${x + 5}px;top:${y + 3}px;font:12px monospace;color:#222`
  document.body.append(d)
}
const scene = new Scene()
const { sun } = buildWorld(scene)
const { root, scene: figure } = await loadFigure()
dress(figure as never)
scene.add(root)
const anim = createAnimator(figure)
const b = begin(take)
anim.reset(b)
const cam = new PerspectiveCamera(32, w / h, 0.1, 100)
// The camera holds one world direction, taken from the take's first heading
const base = b.yaw
const angle =
  { side: Math.PI / 2, front: 0, rear: Math.PI, angle: 2.45, left: -Math.PI / 2 }[view] ?? 0
let shot = 0
for (let i = 0; shot < n && i < 120 * 60; i++) {
  const t = i / 120
  advance(b, inputAt(take, t), defaults, 1 / 120)
  anim.tick(b, 1 / 120)
  if (t + 1e-6 < from + ((to - from) * shot) / Math.max(1, n - 1)) continue
  root.position.set(b.x, b.y, b.z)
  root.rotation.y = b.yaw
  // 'chase' stays behind him through a turn, as in play
  const a = view === 'chase' ? b.heading + Math.PI : base - angle
  cam.position.set(b.x + Math.sin(a) * dist, b.y + 1.15, b.z + Math.cos(a) * dist)
  cam.lookAt(b.x, b.y + 0.84, b.z)
  sun.position.set(b.x + 5, b.y + 12, b.z + 6)
  sun.target.position.set(b.x, b.y, b.z)
  const c = shot % cols,
    r = Math.floor(shot / cols)
  renderer.setViewport(c * w, (rows - 1 - r) * h, w, h)
  renderer.setScissor(c * w, (rows - 1 - r) * h, w, h)
  renderer.render(scene, cam)
  label(`${t.toFixed(2)} ${anim.state.mode} ${b.speed.toFixed(1)}`, c * w, r * h)
  shot++
}
document.title = 'ready'
