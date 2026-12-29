// node scripts/mocap/bake.ts <folder of CMU .bvh files>
// Turns steady takes from the CMU motion capture library into looping gait cycles for
// the mannequin. Writes src/gaits.json. Phase 0 is left foot contact.
import { readFileSync, writeFileSync } from 'node:fs'
import { Quaternion, Vector3 } from 'three'
import { readBvh } from './bvh.ts'

const dir = process.argv[2]
const N = 48
const sources: Record<string, string[]> = JSON.parse(process.env.GAITS ?? 'null') ?? {
  walk: ['35_01', '35_02', '35_03', '35_04', '35_05'],
  jog: ['09_01', '09_02', '09_03', '09_04', '09_05', '09_06', '09_08'],
  run: ['16_45', '16_46'],
  sprint: ['127_08'],
}

// Mannequin bind pose
const file = readFileSync(new URL('../../public/mannequin.glb', import.meta.url))
const nodes = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()).nodes as {
  name: string
  translation?: number[]
}[]
const at = (n: string) =>
  new Vector3().fromArray(
    nodes.find((x) => x.name === 'QuickRigCharacter_' + n)?.translation ?? [0, 0, 0],
  )
const legLength = at('LeftLeg').length() + at('LeftFoot').length()

// mannequin bone, capture joint, capture child used to line up the limb
const map: [string, string, string?, string?][] = [
  ['Hips', 'Hips'],
  ['Spine', 'LowerBack'],
  ['Spine1', 'Spine'],
  ['Spine2', 'Spine1'],
  ['Neck', 'Neck1'],
  ['Head', 'Head'],
  ...(['Left', 'Right'] as const).flatMap((s): [string, string, string?, string?][] => [
    [s + 'Shoulder', s + 'Shoulder'],
    [s + 'Arm', s + 'Arm', s + 'ForeArm', s + 'ForeArm'],
    [s + 'ForeArm', s + 'ForeArm', s + 'Hand', s + 'Hand'],
    [s + 'Hand', s + 'Hand'],
    [s + 'UpLeg', s + 'UpLeg', s + 'Leg', s + 'Leg'],
    [s + 'Leg', s + 'Leg', s + 'Foot', s + 'Foot'],
    [s + 'Foot', s + 'Foot'],
  ]),
]
const bones = map.map((m) => m[0])
const up = new Vector3(0, 1, 0)
type Frame = { hip: Vector3; q: Quaternion[] }
const mirrorName = (n: string) =>
  n.startsWith('Left') ? 'Right' + n.slice(4) : n.startsWith('Right') ? 'Left' + n.slice(5) : n
const mirrored = bones.map((b) => bones.indexOf(mirrorName(b)))
const flip = (q: Quaternion) => new Quaternion(q.x, -q.y, -q.z, q.w)

// The capture skeletons read as leaning forward at the waist even when the person is just
// standing. These are each subject's standing angles in degrees (measured on their own
// standing or walking takes; subject 9 has none, so uses a typical value). Taking them off
// leaves only the lean that belongs to the running.
const standing: Record<string, number[]> = {
  '09': [0, 7, 7, 3],
  '16': [1.5, 7.5, 6.5, 2],
  '35': [-3, 6, 6, 1],
  '127': [4, 8, 6, 0],
}
const trunk = ['Hips', 'Spine', 'Spine1', 'Spine2']

function cycles(name: string) {
  const lean = standing[name.split('_')[0]] ?? [0, 7, 7, 2]
  const upright = bones.map((b) =>
    new Quaternion().setFromAxisAngle(
      new Vector3(1, 0, 0),
      (-(lean[trunk.indexOf(b)] ?? 0) * Math.PI) / 180,
    ),
  )
  const t = readBvh(`${dir}/${name}.bvh`)
  // A few takes open with a glitched frame
  const all = Array.from({ length: t.frames - 6 }, (_, i) => t.sample(i + 3))
  const J = (n: string) => t.index(n)
  const first = all[0].p[J('Hips')],
    last = all.at(-1)!.p[J('Hips')]
  const heading = Math.atan2(last.x - first.x, last.z - first.z)
  const turn = new Quaternion().setFromAxisAngle(up, -heading)
  const bind = t.joints.map((j) => j.offset)
  const srcLeg = bind[J('LeftLeg')].length() + bind[J('LeftFoot')].length()
  const scale = legLength / srcLeg
  const pos = all.map((s) => s.p.map((p) => p.clone().applyQuaternion(turn)))
  const fix = map.map(([, joint, child, boneChild]) => {
    if (!child || !boneChild) return new Quaternion()
    // Direction of this limb in frame i equals delta * bindDirection. Recover bindDirection.
    const d = all[0].p[J(child)]
      .clone()
      .sub(all[0].p[J(joint)])
      .normalize()
      .applyQuaternion(all[0].q[J(joint)].clone().invert())
    return new Quaternion().setFromUnitVectors(at(boneChild).normalize(), d)
  })
  const frames: Frame[] = all.map((s, i) => ({
    hip: pos[i][J('Hips')].clone(),
    q: map.map(([, joint], k) =>
      upright[k].clone().multiply(turn).multiply(s.q[J(joint)]).multiply(fix[k]),
    ),
  }))
  // Foot contacts: low and slow
  const speed = (j: number, i: number) => {
    const a = pos[Math.max(0, i - 2)][j],
      b = pos[Math.min(pos.length - 1, i + 2)][j]
    return a.distanceTo(b) / (4 * t.dt)
  }
  const v = Math.hypot(last.x - first.x, last.z - first.z) / ((all.length - 1) * t.dt)
  const contact = (side: string) => {
    const toe = J(side + 'ToeBase'),
      heel = J(side + 'Foot')
    const low = Math.min(...pos.map((p) => p[toe].y)),
      lowHeel = Math.min(...pos.map((p) => p[heel].y))
    return pos.map((p, i) => {
      const slow = Math.min(speed(toe, i), speed(heel, i)) < Math.max(0.55, v * 0.3)
      return slow && (p[toe].y < low + 0.05 || p[heel].y < lowHeel + 0.04)
    })
  }
  const l = contact('Left'),
    r = contact('Right')
  const rises = (c: boolean[]) =>
    c.flatMap((x, i) => (i > 3 && x && !c[i - 1] && !c[i - 2] && c[i + 5] ? [i] : []))
  const falls = (c: boolean[], from: number) => {
    let i = from
    while (i < c.length && (c[i] || c[i + 1] || c[i + 2])) i++
    return i
  }
  const out: { frames: Frame[]; period: number; stance: number; v: number; scale: number }[] = []
  for (const [c, swap] of [
    [l, false],
    [r, true],
  ] as const) {
    const starts = rises(c)
    for (let k = 0; k + 1 < starts.length; k++) {
      const a = starts[k],
        b = starts[k + 1]
      if ((b - a) * t.dt < 0.35 || (b - a) * t.dt > 1.5) continue
      const dist = frames[b].hip.z - frames[a].hip.z,
        side = frames[b].hip.x - frames[a].hip.x
      const list = Array.from({ length: N }, (_, n) => {
        const x = a + ((b - a) * n) / N,
          i = Math.floor(x),
          f = x - i
        const A = frames[i],
          B = frames[Math.min(frames.length - 1, i + 1)]
        const hip = A.hip.clone().lerp(B.hip, f)
        // Travel removed, so what is left is sway, bob and surge
        hip.z -= frames[a].hip.z + (dist * n) / N
        hip.x -= frames[a].hip.x + (side * n) / N
        const q = A.q.map((p, j) => p.clone().slerp(B.q[j], f))
        return swap
          ? { hip: new Vector3(-hip.x, hip.y, hip.z), q: q.map((_, j) => flip(q[mirrored[j]])) }
          : { hip, q }
      })
      // Close the loop: spread the end-to-start difference over the cycle
      const end = { hip: frames[b].hip.clone(), q: frames[b].q }
      const tail = swap ? end.q.map((_, j) => flip(end.q[mirrored[j]])) : end.q
      const gap = list[0].q.map((q, j) => tail[j].clone().invert().multiply(q))
      const rise = frames[b].hip.y - frames[a].hip.y
      list.forEach((fr, n) => {
        fr.hip.y -= (rise * n) / N
        fr.q.forEach((q, j) => q.multiply(new Quaternion().slerp(gap[j], n / N)))
      })
      const mx = list.reduce((s, f) => s + f.hip.x, 0) / N,
        mz = list.reduce((s, f) => s + f.hip.z, 0) / N
      list.forEach((f) => ((f.hip.x -= mx), (f.hip.z -= mz)))
      out.push({
        frames: list,
        period: (b - a) * t.dt,
        stance: (falls(c, a) - a) / (b - a),
        v: dist / ((b - a) * t.dt),
        scale,
      })
    }
  }
  return out
}

const result: Record<string, unknown> = {}
for (const [gait, takes] of Object.entries(sources)) {
  const all = takes.flatMap(cycles)
  if (!all.length) {
    console.log(gait, 'no full cycle found')
    continue
  }
  const mean = (f: (c: (typeof all)[0]) => number) => all.reduce((s, c) => s + f(c), 0) / all.length
  const frames = Array.from({ length: N }, (_, n) => {
    const hip = new Vector3()
    all.forEach((c) => hip.addScaledVector(c.frames[n].hip, c.scale / all.length))
    const q = bones.map((_, j) => {
      const ref = all[0].frames[n].q[j],
        s = [0, 0, 0, 0]
      for (const c of all) {
        const p = c.frames[n].q[j],
          k = p.dot(ref) < 0 ? -1 : 1
        s[0] += p.x * k
        s[1] += p.y * k
        s[2] += p.z * k
        s[3] += p.w * k
      }
      return new Quaternion(...(s as [number, number, number, number])).normalize()
    })
    return { hip, q }
  })
  // Same gait on both sides: average with the mirror image half a cycle later
  const even = frames.map((f, n) => {
    const o = frames[(n + N / 2) % N]
    return {
      hip: new Vector3((f.hip.x - o.hip.x) / 2, (f.hip.y + o.hip.y) / 2, (f.hip.z + o.hip.z) / 2),
      q: f.q.map((q, j) => {
        const m = flip(o.q[mirrored[j]])
        return q.clone().slerp(m, 0.5)
      }),
    }
  })
  // Stand the lowest point of the shoes on the floor
  const low = Math.min(
    ...even.flatMap((f) =>
      (['Left', 'Right'] as const).flatMap((s) => {
        const Q = (n: string) => f.q[bones.indexOf(n)]
        const a = f.hip
          .clone()
          .add(at(s + 'UpLeg').applyQuaternion(Q('Hips')))
          .add(at(s + 'Leg').applyQuaternion(Q(s + 'UpLeg')))
          .add(at(s + 'Foot').applyQuaternion(Q(s + 'Leg')))
        return [-0.065, 0.103].map(
          (z) => a.clone().add(new Vector3(0, -0.0945, z).applyQuaternion(Q(s + 'Foot'))).y,
        )
      }),
    ),
  )
  even.forEach((f) => (f.hip.y -= low))
  const round = (x: number) => Math.round(x * 1e4) / 1e4
  result[gait] = {
    speed: round(mean((c) => c.v * c.scale)),
    period: round(mean((c) => c.period)),
    stance: round(mean((c) => c.stance)),
    hip: even.map((f) => f.hip.toArray().map(round)),
    q: even.map((f) => f.q.map((q) => q.toArray().map(round))),
  }
  const r = result[gait] as { speed: number; period: number; stance: number }
  console.log(
    gait.padEnd(8),
    'cycles',
    all.length,
    'speed',
    r.speed,
    'period',
    r.period,
    'stance',
    r.stance,
    'hip',
    even
      .map((f) => f.hip.y.toFixed(2))
      .filter((_, i) => i % 6 === 0)
      .join(' '),
  )
}
writeFileSync(
  process.env.OUT ?? new URL('../../src/gaits.json', import.meta.url),
  JSON.stringify({ bones, gaits: result }),
)
