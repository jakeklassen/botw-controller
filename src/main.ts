import {
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type Group,
} from 'three'
import { createAnimator } from './animator.ts'
import { setStyle, usual } from './gaits.ts'
import { advance, clamp, defaults, spawn, targetSpeed, wrap, type Input } from './controller.ts'
import { dress, loadFigure } from './figure.ts'
import { button, connectedPads, gamepadReader } from './gamepad.ts'
import { controls } from './input.ts'
import * as legacy from './legacy/locomotion.ts'
import { createRig } from './legacy/rig.ts'
import { heightAt, mound, stepUp } from './terrain.ts'
import { buildWorld } from './world.ts'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('view')
const renderer = new WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = PCFShadowMap
const scene = new Scene()
const { sun, blocks } = buildWorld(scene)
const camera = new PerspectiveCamera(45, 1, 0.05, 160)
const { root, scene: figure } = await loadFigure()
scene.add(root)
const oldPose = createRig(figure, heightAt)
dress(figure as unknown as Group)
const anim = createAnimator(figure)

const tune = { ...defaults }
let b = spawn()
anim.reset(b)

// The previous project's controller and rig, for a direct comparison
let old: legacy.Body | null = null
const oldTune: legacy.Tuning = {
  acceleration: 65,
  braking: 45,
  turning: 22,
  sprint: 8.1,
  jump: 1.35,
  quick: true,
}
const oldPace = { ...defaults, walk: 1.575, run: 5.556, sprint: 8.1 }
function swap() {
  if (old) {
    const o = old
    b = spawn()
    Object.assign(b, {
      x: o.x,
      y: o.y,
      z: o.z,
      vx: o.vx,
      vy: o.vy,
      vz: o.vz,
      yaw: o.yaw,
      goalYaw: o.yaw,
      grounded: o.grounded,
    })
    b.speed = legacy.speed(o)
    b.heading = b.speed > 0.1 ? Math.atan2(o.vx, o.vz) : o.yaw
    old = null
    anim.reset(b)
  } else {
    old = legacy.spawn('Trail')
    Object.assign(old, {
      x: b.x,
      y: b.y,
      z: b.z,
      vx: b.vx,
      vy: b.vy,
      vz: b.vz,
      yaw: b.yaw,
      grounded: b.grounded,
    })
    // Joints the earlier rig never touches
    figure.traverse((n) => {
      if (/_(Spine1|Head|LeftToeBase|RightToeBase)$/.test(n.name)) n.quaternion.identity()
    })
  }
  label()
}

const rings = [0, 1].map(() => {
  const m = new Mesh(
    new RingGeometry(0.1, 0.14, 24),
    new MeshBasicMaterial({ color: '#b9543c', depthTest: false, transparent: true }),
  )
  m.geometry.rotateX(-Math.PI / 2)
  m.renderOrder = 2
  m.visible = false
  scene.add(m)
  return m
})
let slow = false,
  marks = false
const readPad = gamepadReader()
let pad = readPad([])
const input = controls(canvas, reset)
const cam = { at: new Vector3(0, 1.2, 0), vel: new Vector3(), dist: 5, idle: 0, fov: 45 }
function reset() {
  b = spawn()
  if (old) old = legacy.spawn('Trail')
  if (old) old.z = 0
  anim.reset(b)
  input.view.yaw = 0
  input.view.pitch = 0.27
  cam.at.set(0, 1.2, 0)
}

function label() {
  const l = pad.labels
  $('swap').textContent = old ? 'Previous controller' : 'New controller'
  $('slow').setAttribute('aria-pressed', String(slow))
  $('marks').setAttribute('aria-pressed', String(marks))
  const keys = l
    ? [
        ['LS', 'Move'],
        [l.trigger, 'Sprint'],
        [l.south, 'Jump'],
        ['R3', 'Centre'],
        [l.bumpers.split('/')[0], 'Compare'],
        [l.view, 'Reset'],
      ]
    : [
        ['WASD / Arrows', 'Move'],
        ['Shift', 'Sprint'],
        ['C', 'Walk'],
        ['Space', 'Jump'],
        ['Drag', 'Look'],
        ['V', 'Compare'],
        ['T', 'Slow'],
        ['F', 'Contacts'],
        ['R', 'Reset'],
      ]
  $('keys').innerHTML = keys.map(([k, v]) => `<span><kbd>${k}</kbd> ${v}</span>`).join('')
}
const toggles: Record<string, () => void> = {
  KeyV: swap,
  KeyT: () => (slow = !slow),
  KeyF: () => (marks = !marks),
}
addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !toggles[e.code]) return
  toggles[e.code]()
  label()
})
for (const [id, code] of [
  ['swap', 'KeyV'],
  ['slow', 'KeyT'],
  ['marks', 'KeyF'],
])
  $(id).onclick = (e) => {
    toggles[code]()
    label()
    // Give Space back to the jump
    ;(e.currentTarget as HTMLElement).blur()
  }
const limits = {
  walk: [0.8, 2.2, 'm/s'],
  run: [3, 6, 'm/s'],
  sprint: [4.5, 8, 'm/s'],
  acceleration: [8, 50, 'm/s²'],
  braking: [8, 50, 'm/s²'],
  skid: [14, 60, 'm/s²'],
  turning: [0.4, 2, '×'],
  jump: [0.6, 2.4, 'm'],
} as const
const panel = $('panel')
for (const [k, [min, max, unit]] of Object.entries(limits) as [
  keyof typeof limits,
  readonly [number, number, string],
][]) {
  const row = document.createElement('label')
  row.innerHTML = `<span>${k[0].toUpperCase() + k.slice(1)}</span><output></output><input type="range" min="${min}" max="${max}" step="0.1">`
  const [out, range] = [row.querySelector('output')!, row.querySelector('input')!]
  const show = () => (out.textContent = `${tune[k].toFixed(1)} ${unit}`)
  range.valueAsNumber = tune[k]
  range.oninput = () => {
    tune[k] = range.valueAsNumber
    show()
  }
  range.onchange = () => range.blur()
  show()
  panel.append(row)
}
{
  // How much of the character's own style to wear over the plain stride
  const row = document.createElement('label')
  row.innerHTML = `<span>Style</span><output></output><input type="range" min="0" max="1" step="0.05">`
  const [out, range] = [row.querySelector('output')!, row.querySelector('input')!]
  const show = () => (out.textContent = `${Math.round(range.valueAsNumber * 100)}%`)
  range.valueAsNumber = usual
  range.oninput = () => {
    setStyle(range.valueAsNumber)
    show()
  }
  range.onchange = () => range.blur()
  show()
  panel.prepend(row)
}
$('tune').onclick = () => {
  panel.hidden = !panel.hidden
  $('tune').setAttribute('aria-expanded', String(!panel.hidden))
  $('tune').blur()
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
}
addEventListener('resize', resize)
resize()
label()

const ray = new Raycaster(),
  dir = new Vector3()
let last = performance.now()
let shown = ''
const wall = (x: number, z: number) => heightAt(x, z) - stepUp

function frame() {
  const now = performance.now()
  const real = Math.min(0.05, (now - last) / 1000)
  last = now
  const dt = real * (slow ? 0.25 : 1)
  const before = pad.labels
  pad = readPad(connectedPads(), document.hasFocus() && !document.hidden)
  if (pad.pressed & button.leftBumper) swap()
  if (pad.pressed & button.view) reset()
  if (pad.labels !== before) label()
  const body = old ?? b
  const c = input.read(real, pad, body.yaw)
  const sin = Math.sin(c.yaw),
    cos = Math.cos(c.yaw)
  const size = Math.hypot(c.x, c.z)
  const k = 1 / Math.max(1, size)
  const move: Input = {
    x: (c.x * cos + c.z * sin) * k,
    z: (c.z * cos - c.x * sin) * k,
    sprint: c.sprint,
    walk: c.walk,
    jump: c.trigger,
    jumpHeld: c.jumpHeld,
  }
  // Substeps divide the frame exactly, so motion never beats against the display
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6))
  for (let i = 0; i < n && dt > 0; i++) {
    if (old) {
      old.jumpHeld = move.jumpHeld
      if (move.jump && !i) old.buffer = 0.13
      const v = targetSpeed(Math.min(1, size), move, oldPace) / (Math.min(1, size) || 1)
      legacy.advance(old, move.x * v, move.z * v, oldTune, dt / n, heightAt, wall)
    } else {
      advance(b, i ? { ...move, jump: false } : move, tune, dt / n)
      anim.tick(b, dt / n)
    }
  }
  if (old) oldPose(old, now / 1000)
  const p = old ?? b
  root.position.set(p.x, p.y, p.z)
  root.rotation.y = p.yaw
  const speed = old ? legacy.speed(old) : b.speed

  rings.forEach((r, i) => {
    const f = anim.state.feet[i]
    r.visible = marks && !old && f.planted
    r.position.set(f.at.x + Math.sin(f.yaw) * 0.03, f.at.y + 0.01, f.at.z + Math.cos(f.yaw) * 0.03)
  })

  // Camera. A little lag shows acceleration. It drifts round behind a player who strafes.
  cam.idle = c.looking ? 0 : cam.idle + real
  const heading = old ? old.yaw : b.heading
  const drift = Math.sin(wrap(heading + Math.PI - input.view.yaw))
  input.view.yaw +=
    drift *
    0.75 *
    real *
    clamp(speed / 5, 0, 1) *
    clamp((cam.idle - 0.5) * 2, 0, 1) *
    (slow ? 0.25 : 1)
  const follow = 1 - Math.exp(-dt * 13)
  cam.at.x += (p.x - cam.at.x) * follow
  cam.at.z += (p.z - cam.at.z) * follow
  const high = p.y + 1.2
  cam.at.y += (high - cam.at.y) * (1 - Math.exp(-dt * (p.grounded ? 8 : high < cam.at.y ? 7 : 3.5)))
  const { yaw, pitch, distance } = input.view
  dir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
  ray.set(cam.at, dir)
  ray.far = distance + 0.25
  const hit = ray.intersectObjects(blocks.children, false)[0]
  const limit = hit ? Math.max(0.5, hit.distance - 0.25) : distance
  cam.dist = Math.min(limit, cam.dist + (limit - cam.dist) * (1 - Math.exp(-real * 7)))
  camera.position.copy(cam.at).addScaledVector(dir, cam.dist)
  camera.position.y = Math.max(
    camera.position.y,
    mound(camera.position.x, camera.position.z) + 0.15,
  )
  camera.lookAt(cam.at)
  cam.fov += (45 + 5 * clamp(speed - 4.6, 0, 1) - cam.fov) * (1 - Math.exp(-dt * 4))
  camera.fov = cam.fov
  camera.updateProjectionMatrix()
  sun.position.set(p.x + 6, p.y + 16, p.z + 7)
  sun.target.position.set(p.x, p.y, p.z)
  renderer.render(scene, camera)

  const state = !p.grounded
    ? p.vy > 0
      ? 'Jump'
      : 'Fall'
    : !old && b.skid
      ? 'Turn'
      : speed < 0.05
        ? 'Idle'
        : !old && !b.wants
          ? 'Stop'
          : speed < 2.2
            ? 'Walk'
            : speed < 5
              ? 'Run'
              : 'Sprint'
  const text = speed.toFixed(1) + state
  if (text !== shown) {
    shown = text
    $('meter').querySelector('b')!.textContent = speed.toFixed(1)
    $('meter').querySelector('span')!.textContent = state
  }
}
renderer.setAnimationLoop(frame)
