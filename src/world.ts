import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
} from 'three'
import { arena, mound, solids, topOf, type Solid } from './terrain.ts'

function grid(line: string, fill: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = fill
  g.fillRect(0, 0, 256, 256)
  g.strokeStyle = line
  g.lineWidth = 3
  g.strokeRect(0, 0, 256, 256)
  g.lineWidth = 1
  g.beginPath()
  for (const n of [64, 128, 192]) {
    g.moveTo(n, 0)
    g.lineTo(n, 256)
    g.moveTo(0, n)
    g.lineTo(256, n)
  }
  g.stroke()
  const t = new CanvasTexture(c)
  t.wrapS = t.wrapT = RepeatWrapping
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  return t
}

// A box whose top may slope. World-space UVs keep every grid square one metre.
function wedge(s: Solid) {
  const x0 = s.x - s.w / 2,
    x1 = s.x + s.w / 2,
    z0 = s.z - s.d / 2,
    z1 = s.z + s.d / 2
  const top = (x: number, z: number) => [x, topOf(s, x, z), z]
  const a = top(x0, z0),
    b = top(x1, z0),
    c = top(x1, z1),
    d = top(x0, z1)
  const pos: number[] = [],
    uv: number[] = []
  const quad = (p: number[][], map: (v: number[]) => number[]) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      pos.push(...p[i])
      uv.push(...map(p[i]))
    }
  }
  const down = (v: number[]) => [v[0], 0, v[2]]
  quad([a, d, c, b], (v) => [v[0], v[2]])
  quad([d, down(d), down(c), c], (v) => [v[0], v[1]])
  quad([b, down(b), down(a), a], (v) => [v[0], v[1]])
  quad([a, down(a), down(d), d], (v) => [v[2], v[1]])
  quad([c, down(c), down(b), b], (v) => [v[2], v[1]])
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  g.computeVertexNormals()
  return g
}

export function buildWorld(scene: Scene) {
  scene.background = new Color('#cfd3cf')
  scene.fog = new Fog('#cfd3cf', 24, 80)
  scene.add(new HemisphereLight('#ffffff', '#a39f93', 1.7))
  const sun = new DirectionalLight('#fff3dc', 2.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  const cam = sun.shadow.camera
  cam.left = cam.bottom = -9
  cam.right = cam.top = 9
  cam.far = 50
  sun.shadow.normalBias = 0.02
  scene.add(sun, sun.target)

  const size = arena * 2
  const floor = new PlaneGeometry(size, size, size * 5, size * 5)
  floor.rotateX(-Math.PI / 2)
  const p = floor.getAttribute('position'),
    uv = floor.getAttribute('uv')
  for (let i = 0; i < p.count; i++) {
    p.setY(i, mound(p.getX(i), p.getZ(i)))
    uv.setXY(i, p.getX(i), p.getZ(i))
  }
  floor.computeVertexNormals()
  const ground = new Mesh(
    floor,
    new MeshStandardMaterial({ map: grid('#a4a89f', '#bbbfb6'), roughness: 0.95 }),
  )
  ground.receiveShadow = true
  scene.add(ground)

  const blocks = new Group()
  const flat = new MeshStandardMaterial({ map: grid('#7f8b86', '#96a39d'), roughness: 0.9 }),
    slope = new MeshStandardMaterial({ map: grid('#b08a4e', '#c9a366'), roughness: 0.9 })
  for (const s of solids) {
    const m = new Mesh(wedge(s), s.h2 === undefined ? flat : slope)
    m.castShadow = m.receiveShadow = true
    blocks.add(m)
  }
  scene.add(blocks)
  return { sun, blocks }
}
