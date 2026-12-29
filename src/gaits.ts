import { Matrix4, Quaternion, Vector3 } from 'three'
import data from './gaits.json' with { type: 'json' }
import { arm, fold, styles, trunk, type Style } from './style.ts'

// Captured human gait cycles (CMU Graphics Lab motion capture), fitted to the
// mannequin by scripts/mocap/bake.ts and blended by speed. Phase 0 is left contact.
export const bones = data.bones
export const boneIndex = Object.fromEntries(bones.map((b, i) => [b, i])) as Record<string, number>
type Cycle = { speed: number; period: number; stance: number; hip: number[][]; q: number[][][] }
const pack = (c: Cycle) => ({
  // How far the person really travelled in one stride, on the mannequin's legs
  stride: c.speed * c.period,
  period: c.period,
  hip: c.hip.map((h) => new Vector3().fromArray(h)),
  q: c.q.map((f) => f.map((q) => new Quaternion().fromArray(q))),
})
const g = data.gaits as unknown as Record<string, Cycle>
const N = data.gaits.walk.hip.length
type Clip = ReturnType<typeof pack>
const shape = {
  up: [new Vector3(0.096, 0, 0), new Vector3(-0.096, 0, 0)],
  leg: [new Vector3(0.012, -0.41, 0), new Vector3(-0.012, -0.41, 0)],
  foot: [new Vector3(0.007, -0.345, 0), new Vector3(-0.007, -0.345, 0)],
}
export const blank = () => ({
  hip: new Vector3(),
  q: bones.map(() => new Quaternion()),
  legs: [0, 1].map(() => ({ ankle: new Vector3(), hinge: new Vector3(), pitch: 0, yaw: 0 })),
})
export type Sample = ReturnType<typeof blank>
const a = new Quaternion(),
  b = new Quaternion(),
  v = new Vector3(),
  w = new Vector3()

// Ankle, knee hinge and shoe angle of one leg
function solve(hip: Vector3, q: Quaternion[], side: number, leg: Sample['legs'][0]) {
  const name = side ? 'Right' : 'Left'
  const thigh = q[boneIndex[name + 'UpLeg']],
    foot = q[boneIndex[name + 'Foot']]
  leg.ankle
    .copy(shape.up[side])
    .applyQuaternion(q[0])
    .add(hip)
    .add(v.copy(shape.leg[side]).applyQuaternion(thigh))
    .add(v.copy(shape.foot[side]).applyQuaternion(q[boneIndex[name + 'Leg']]))
  leg.hinge.set(1, 0, 0).applyQuaternion(thigh)
  w.set(0, 0, 1).applyQuaternion(foot)
  // Keeps counting past vertical, where the sole faces up behind the runner
  leg.pitch = Math.atan2(-w.y, w.z)
  // Past vertical the heading of the shoe is meaningless
  leg.yaw = w.z > 0.35 ? Math.max(-0.5, Math.min(0.5, Math.atan2(w.x, w.z))) : 0
}
// When the captured foot really touches and leaves the ground
function contact(c: Clip) {
  const leg = blank().legs[0]
  const at = (i: number) => {
    const k = (i + N) % N
    solve(c.hip[k], c.q[k], 0, leg)
    const p = leg.pitch,
      low = leg.ankle.y - 0.0945 * Math.cos(p) - (p > 0 ? 0.103 : 0.065) * Math.sin(Math.abs(p))
    // Where the heel or ball is, fore and aft of the pelvis
    const z = leg.ankle.z - (p > 0 ? -0.103 : 0.065) * Math.cos(p) - 0.0945 * Math.sin(p)
    return { low, z }
  }
  let off = 4
  while (off < N * 0.7 && at(off).low < 0.022) off++
  // A foot can skim the ground while it still reaches forward. It is only down once the body
  // is travelling over it.
  const speed = (i: number) => ((at(i - 1).z - at(i + 1).z) * N) / 2 / c.stride
  let on = -Math.round(N * 0.12)
  while (on < N * 0.1 && !(at(on).low < 0.016 && speed(on) > 0.5)) on++
  return { on, stance: (off - on) / N }
}
const m4 = new Matrix4(),
  X = new Vector3(),
  Y = new Vector3(),
  Z = new Vector3()
function basis(out: Quaternion, dir: Vector3, pole: Vector3) {
  Y.copy(dir).normalize().negate()
  Z.copy(pole).addScaledVector(Y, -pole.dot(Y)).normalize()
  return out.setFromRotationMatrix(m4.makeBasis(X.crossVectors(Y, Z), Y, Z))
}
const ahead = new Vector3(0, 0, 1)
const bind = [0, 1].map((k) => ({
  thigh: basis(new Quaternion(), shape.leg[k], ahead).invert(),
  shin: basis(new Quaternion(), shape.foot[k], ahead).invert(),
}))
// Pass the foot below the hip, never up into it, or the thigh whips round to make room
export function clear(leg: Vector3) {
  const flat = leg.x * leg.x + leg.z * leg.z
  const room = 0.37 * 0.37 - flat
  if (room > 0) leg.y = Math.min(leg.y, -Math.sqrt(room))
  return leg
}
// Put the character on the captured footwork
function restyle(hip: Vector3[], q: Quaternion[][], stance: number, s: Style, much: number) {
  const plain = q.map((f) => f.map((p) => p.clone()))
  const fade = (k: number, name: string) =>
    q[k][boneIndex[name]].slerpQuaternions(
      plain[k][boneIndex[name]],
      q[k][boneIndex[name]].clone(),
      much,
    )
  const mean = hip.reduce((n, h) => n + h.y, 0) / N
  const body = ['Hips', 'Spine', 'Spine1', 'Spine2'].map((n) => boneIndex[n])
  hip.forEach((h, k) => {
    const legs = [0, 1].map((side) => {
      const leg = blank().legs[0]
      solve(h, q[k], side, leg)
      return leg
    })
    trunk(
      s,
      k / N,
      body.map((n) => q[k][n]),
    )
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2']) fade(k, n)
    h.y = mean + (h.y - mean) * (1 + (s.bounce - 1) * much) - s.sink * much
    legs.forEach((leg, side) => {
      const name = side ? 'Right' : 'Left'
      const at = (n: string) => q[k][boneIndex[name + n]]
      const u = (((k / N + side / 2) % 1) - stance) / (1 - stance)
      const lift = fold(u),
        kick = s.kick * much
      leg.ankle.y += kick * lift
      leg.ankle.z -= kick * 0.45 * lift
      leg.ankle.x += (side ? -1 : 1) * kick * 0.15 * lift
      const from = shape.up[side].clone().applyQuaternion(q[k][0]).add(h)
      const to = leg.ankle.clone().sub(from)
      clear(to)
      const a = shape.leg[side].length(),
        b = shape.foot[side].length()
      const d = Math.min(a + b - 0.004, to.length())
      to.normalize()
      const pole = to.clone().cross(leg.hinge).normalize()
      const along = (a * a - b * b + d * d) / (2 * d)
      const knee = to
        .clone()
        .multiplyScalar(along)
        .addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)))
      const shin = to.clone().multiplyScalar(d).sub(knee)
      const before = at('Leg').clone()
      basis(at('UpLeg'), knee, pole).multiply(bind[side].thigh)
      basis(at('Leg'), shin, pole).multiply(bind[side].shin)
      // In the air the shoe goes with the shin. On the ground it keeps its captured roll.
      const w = Math.min(1, lift * 1.6)
      const carried = at('Leg').clone().multiply(before.invert()).multiply(at('Foot'))
      at('Foot').slerp(carried, w)
      arm(
        s,
        side ? -1 : 1,
        k / N,
        ['Arm', 'ForeArm', 'Hand'].map((n) => at(n)),
      )
      at('Shoulder').copy(q[k][body[3]])
      for (const n of ['Shoulder', 'Arm', 'ForeArm', 'Hand']) fade(k, name + n)
    })
  })
}
// Start each stride on the frame the heel really touches
const anchor = (speed: number, name: keyof typeof styles, much: number) => {
  const c = pack(g[name])
  const { on, stance } = contact(c)
  const turn = <T extends { clone(): T }>(list: T[]) =>
    list.map((_, i) => list[(i + on + N) % N].clone())
  const hip = turn(c.hip),
    q = c.q.map((_, i) => c.q[(i + on + N) % N].map((p) => p.clone()))
  restyle(hip, q, stance, styles[name], much)
  return { speed, stance, stride: c.stride, period: c.period, hip, q }
}
// The game speed each stride is used at: close to the speed it was recorded at. One person
// per gait, never a blend of two people at the speeds players spend their time at.
const build = (much: number) => [
  anchor(1.15, 'walk', much),
  anchor(3, 'jog', much),
  anchor(4.4, 'run', much),
  anchor(5.6, 'sprint', much),
]
// How much of the style to wear: 0 is the plain recorded runner, 1 is everything in style.ts
export const usual = 0.5
export let anchors = build(usual)
export const setStyle = (much: number) => void (anchors = build(much))

export function between(speed: number) {
  let i = 0
  while (i < anchors.length - 2 && speed > anchors[i + 1].speed) i++
  const t = Math.min(
    1,
    Math.max(0, (speed - anchors[i].speed) / (anchors[i + 1].speed - anchors[i].speed)),
  )
  return { i, t: t * t * (3 - 2 * t) }
}
const mix = (speed: number, key: 'stance' | 'stride') => {
  const { i, t } = between(speed)
  return anchors[i][key] + (anchors[i + 1][key] - anchors[i][key]) * t
}
export const capturedStance = (speed: number) => mix(speed, 'stance')
export const capturedStride = (speed: number) => mix(speed, 'stride')
export function sampleGait(speed: number, phase: number, out: Sample) {
  const { i, t } = between(speed)
  const p = ((phase % 1) + 1) % 1
  const f = p * N,
    k = Math.floor(f) % N,
    n = (k + 1) % N,
    r = f - Math.floor(f)
  const A = anchors[i],
    B = anchors[i + 1]
  out.hip.lerpVectors(A.hip[k], A.hip[n], r).lerp(v.lerpVectors(B.hip[k], B.hip[n], r), t)
  for (let j = 0; j < bones.length; j++) {
    a.slerpQuaternions(A.q[k][j], A.q[n][j], r)
    b.slerpQuaternions(B.q[k][j], B.q[n][j], r)
    out.q[j].slerpQuaternions(a, b, t)
  }
  solve(out.hip, out.q, 0, out.legs[0])
  solve(out.hip, out.q, 1, out.legs[1])
  return out
}
