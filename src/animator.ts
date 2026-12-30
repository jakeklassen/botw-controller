import { Bone, Euler, Matrix4, Mesh, Quaternion, Vector3, type Object3D } from 'three'
import { clamp, defaults, lerp, smooth, wrap, type Body } from './controller.ts'
import { heightAt, normalAt, stepUp, supportAt } from './terrain.ts'
import { blank, boneIndex, capturedStance, capturedStride, sampleGait, clear } from './gaits.ts'
import { CarryPoint, CarryTurn } from './ease.ts'
import { bend } from './style.ts'

// Strides come from captured human motion (gaits.ts). Everything between strides is
// computed. Feet are contacts in the world:
// once a foot lands it stays put, and the pelvis and knees are solved around it.
const { sin, cos, min, max, abs, exp, hypot, sqrt } = Math

// Mannequin measurements, metres
const ankle = 0.0945
const ball = 0.103
const heel = 0.065
const thighLength = hypot(0.41, 0.012)
const shinLength = hypot(0.345, 0.007)
const legReach = (thighLength + shinLength) * 0.994

// Smooth curve through authored keys
type Keys = readonly (readonly [number, number])[]
export function curve(t: number, k: Keys) {
  if (t <= k[0][0]) return k[0][1]
  const n = k.length - 1
  if (t >= k[n][0]) return k[n][1]
  let i = 0
  while (t > k[i + 1][0]) i++
  const slope = (j: number) => {
    const a = k[max(0, j - 1)],
      b = k[min(n, j + 1)]
    return j === 0 || j === n ? 0 : (b[1] - a[1]) / (b[0] - a[0])
  }
  const w = k[i + 1][0] - k[i][0],
    s = (t - k[i][0]) / w
  const s2 = s * s,
    s3 = s2 * s
  return (
    (2 * s3 - 3 * s2 + 1) * k[i][1] +
    (s3 - 2 * s2 + s) * w * slope(i) +
    (3 * s2 - 2 * s3) * k[i + 1][1] +
    (s3 - s2) * w * slope(i + 1)
  )
}
const line = (v: number, k: Keys) => {
  for (let i = 1; i < k.length; i++)
    if (v < k[i][0])
      return lerp(k[i - 1][1], k[i][1], clamp((v - k[i - 1][0]) / (k[i][0] - k[i - 1][0]), 0, 1))
  return k[k.length - 1][1]
}
const hermite = (a: number, ma: number, b: number, mb: number, t: number) => {
  const t2 = t * t,
    t3 = t2 * t
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * ma + (3 * t2 - 2 * t3) * b + (t3 - t2) * mb
}

export function gait(v: number) {
  const run = smooth(v, 1.9, 4)
  const sprint = smooth(v, 4.4, 5.6)
  // Strides per second, within a tenth or so of the person's own cadence. The rest of the
  // speed comes from a slightly longer stride. Contact and flight keep their real rhythm.
  const rate = line(v, [
    [0, 0.8],
    [1.15, 0.97],
    [3, 1.33],
    [4.4, 1.56],
    [5.6, 1.8],
    [10, 2.4],
  ])
  const stretch = clamp(v / rate / capturedStride(v), 0.3, 1.3)
  return { run, sprint, rate, stretch, stance: capturedStance(v) }
}
export type Gait = ReturnType<typeof gait>

// Ankle position relative to the flat contact point as the shoe rolls on heel or ball
function roll(a: number) {
  const p = a > 0 ? ball : -heel
  return { z: p - p * cos(a) + ankle * sin(a), y: ankle * cos(a) + p * sin(a) }
}

class Spring {
  v = 0
  x = 0
  w: number
  z: number
  constructor(w: number, z = 1) {
    this.w = w
    this.z = z
  }
  to(goal: number, dt: number) {
    this.v += (this.w * this.w * (goal - this.x) - 2 * this.z * this.w * this.v) * dt
    this.x += this.v * dt
    return this.x
  }
}
const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * exp(-rate * dt)

type P = { x: number; y: number; z: number }
const foot = (side: 1 | -1) => ({
  side,
  planted: true,
  // Contact point in the world while planted
  at: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 } as P,
  yaw: Math.PI,
  // Heel up is positive, toes up is negative
  pitch: 0,
  // How far the shoe is bent at the ball
  bend: 0,
  need: 0,
  // How much the knee still follows the shoe, 1 while planted
  grip: 0,
  // How far a turn has pulled this swing in under the body, 0..1
  tuck: 0,
  // How far behind the body it was when it left the ground
  back: 0,
  // Out of reach even up on the toes: time to let go
  strain: false,
  // Ankle in world space, updated for every state, and its velocity
  ankle: { x: 0, y: ankle, z: 0 },
  vel: { x: 0, y: 0, z: 0 },
  // Seconds since it really left the ground, however often the swing is redirected
  aloft: 0,
  // Current swing
  u: 0,
  span: 0.2,
  lift: 0.5,
  from: { x: 0, y: 0, z: 0 },
  drift: { x: 0, y: 0, z: 0 },
  fromPitch: 0,
  fromFloor: 0,
  // Height above that floor at release, so stairs under the body cannot lift the foot
  fromRise: 0,
  // Extra lift to clear a lip
  raise: 0,
  // Lift that carries it over the nose of a step on the way down
  skim: 0,
  // Detour round the other leg
  aside: 0,
  // Eased height of the ground this step is heading for
  aim: 0,
  since: 0,
  // Airborne ankle, relative to the body
  hang: { x: 0, y: 0, z: 0 },
  hangVel: { x: 0, y: 0, z: 0 },
})
export type Foot = ReturnType<typeof foot>

// Share of the remaining turn to take this tick so that it completes with the step
const twist = (u: number, step: number) => min(0.35, (1.8 * step) / max(0.08, 1 - u))

// Slow down past a limit behind the body instead of stopping dead on it
const ease = (z: number, limit: number) =>
  z > limit ? z : limit - 0.09 * (1 - exp((z - limit) / 0.09))

const restX = 0.155
// Turning faster than this, in radians a second, is a pivot and not a curve
const hard = 4

// How far he still travels in a braced reversal
const stopping = (b: Body) => (b.speed * b.speed) / (2 * defaults.skid)

// Rise per metre of the surface itself along the way he goes. Step edges read as level.
function incline(b: Body) {
  const n = normalAt(b.x, b.z)
  return -(n.x * sin(b.heading) + n.z * cos(b.heading)) / n.y
}

// Arms through a jump, keyed by falling speed: launch, top, on the way down, touchdown
type Stroke = { swing: Keys; bend: Keys; open: Keys }
const stroke = (swing: number[], bend: number[], open: number[]): Stroke => {
  const keys = (v: number[]) => v.map((x, i) => [[-6, 0, 5, 9][i], x] as const)
  return { swing: keys(swing), bend: keys(bend), open: keys(open) }
}
const leaps = {
  front: stroke([0.95, 0.72, 0.22, -0.15], [1.0, 0.95, 0.75, 0.85], [0.42, 0.48, 0.5, 0.4]),
  back: stroke([-1, -0.75, -0.2, 0.25], [1.05, 0.8, 1, 1.3], [0.45, 0.52, 0.42, 0.3]),
}
const hops = {
  front: stroke([0.62, 0.55, 0.3, 0.1], [0.95, 0.9, 0.75, 0.6], [0.32, 0.42, 0.48, 0.4]),
  back: stroke([0.35, 0.36, 0.22, 0.06], [0.8, 0.8, 0.7, 0.55], [0.36, 0.48, 0.52, 0.42]),
}

export function createAnimator(scene: Object3D) {
  const bone = (n: string) => scene.getObjectByName('QuickRigCharacter_' + n) as Bone
  const hips = bone('Hips'),
    spine = bone('Spine'),
    spine1 = bone('Spine1'),
    chest = bone('Spine2'),
    neck = bone('Neck'),
    head = bone('Head')
  const limbs = ([1, -1] as const).map((side) => {
    const s = side === 1 ? 'Left' : 'Right'
    return {
      side,
      thigh: bone(s + 'UpLeg'),
      shin: bone(s + 'Leg'),
      foot: bone(s + 'Foot'),
      toe: bone(s + 'ToeBase'),
      clavicle: bone(s + 'Shoulder'),
      arm: bone(s + 'Arm'),
      fore: bone(s + 'ForeArm'),
      hand: bone(s + 'Hand'),
      mesh: scene.getObjectByName(s + '_Hand') as Mesh | undefined,
    }
  })
  const make = () => ({
    mode: 'step' as 'cycle' | 'step' | 'air',
    time: 0,
    phase: 0,
    feet: [foot(1), foot(-1)],
    v: 0,
    // Which foot stands in front at rest, and which knee leads a jump
    lead: 1,
    // Stride blended from the capture for this tick
    stride: blank(),
    brakeFoot: 0,
    // Seconds left in which a gap in the input counts as tapping and not as a stop
    tapping: 0,
    wanted: false,
    idle: 0,
    skidSide: 1,
    skidding: false,
    pivot: 0,
    leadSoft: 1,
    cycle: 0,
    air: 0,
    skid: 0,
    // Incline underfoot, and the share of it the trunk answers
    incline: 0,
    slope: 0,
    // Share of a running take-off in this jump
    leap: 0,
    // Vertical speed in the air. Kept after landing so the pose blends out instead of popping
    vy: 0,
    // Falling further than any jump, 0..1
    fall: 0,
    // How much planted feet are being taken round by a turn on the spot
    carry: 0,
    brake: 0,
    // How steeply he is running downhill, 0..1
    down: 0,
    still: 0,
    stepOffset: 0,
    drop: 0,
    lastVx: 0,
    lastVz: 0,
    ax: 0,
    az: 0,
    pitch: new Spring(25, 0.62),
    bank: new Spring(16, 0.7),
    // Running a curve: -1 to his right, 1 to his left
    curve: new Spring(12, 0.85),
    twist: new Spring(13, 0.6),
    squash: new Spring(17, 0.62),
    look: new Spring(16, 0.9),
    nod: new Spring(12, 0.8),
    swayX: new Spring(9, 0.8),
    armLag: new Spring(11, 0.42),
    // Left and right are never quite in step
    arms: [1, 0.86].map((k) => ({
      swing: new Spring(19 * k, 0.62),
      bend: new Spring(14 * k, 0.55),
      open: new Spring(12 * k, 0.7),
    })),
    spread: new Spring(11, 0.5),
    reach: new Spring(12, 0.8),
    // Momentum of each part when the pose it is given jumps. Hands are looser than the trunk.
    keep: {
      hip: new CarryPoint(60, 30),
      trunk: [0, 1, 2, 3, 4, 5].map(() => new CarryTurn(170, 24)),
      arms: [0, 1].map(() => [0, 1, 2, 3].map((k) => new CarryTurn(k > 1 ? 420 : 340, 22))),
    },
  })
  let s = make()

  // --- frames -------------------------------------------------------------
  const local = (b: Body, p: P): P => {
    const dx = p.x - b.x,
      dz = p.z - b.z
    return {
      x: dx * cos(b.yaw) - dz * sin(b.yaw),
      y: p.y - b.y,
      z: dx * sin(b.yaw) + dz * cos(b.yaw),
    }
  }
  const world = (b: Body, p: P): P => ({
    x: b.x + p.x * cos(b.yaw) + p.z * sin(b.yaw),
    y: b.y + p.y,
    z: b.z + p.z * cos(b.yaw) - p.x * sin(b.yaw),
  })
  const turn = (b: Body, p: P): P => ({
    x: p.x * cos(b.yaw) - p.z * sin(b.yaw),
    y: p.y,
    z: p.x * sin(b.yaw) + p.z * cos(b.yaw),
  })

  const up = new Vector3(0, 1, 0),
    n = new Vector3(),
    qa = new Quaternion(),
    qb = new Quaternion(),
    va = new Vector3()
  const xAxis = new Vector3(1, 0, 0)
  function ground(f: Foot, out: Quaternion) {
    out.setFromUnitVectors(up, n.set(f.normal.x, f.normal.y, f.normal.z))
    return out.multiply(qa.setFromAxisAngle(up, f.yaw))
  }
  function settle(f: Foot, a: number) {
    const r = roll(a)
    ground(f, qb)
    va.set(0, r.y, r.z).applyQuaternion(qb)
    f.ankle.x = f.at.x + va.x
    f.ankle.y = f.at.y + va.y
    f.ankle.z = f.at.z + va.z
  }

  // --- footwork -----------------------------------------------------------
  // Ground a foot could use. More than a step up is a wall and more than a
  // step down is a ledge, so in both cases stay at body height.
  const top = stepUp + 0.08
  const footing = (b: Body, x: number, z: number) => {
    const h = heightAt(x, z)
    return Math.abs(h - b.y) > top ? b.y : h
  }
  const tread = (b: Body, x: number, z: number, yaw: number) => {
    const h = supportAt(x, z, yaw)
    return Math.abs(h - b.y) > top ? b.y : h
  }
  function plant(b: Body, f: Foot) {
    const r = roll(f.pitch)
    f.at.x = f.ankle.x - r.z * sin(f.yaw)
    f.at.z = f.ankle.z - r.z * cos(f.yaw)
    const floor = footing(b, f.at.x, f.at.z)
    f.at.y = tread(b, f.at.x, f.at.z, f.yaw)
    f.normal = f.at.y > floor ? { x: 0, y: 1, z: 0 } : normalAt(f.at.x, f.at.z)
    f.planted = true
    f.aloft = 0
    f.since = 0
    f.need = 0
    settle(f, f.pitch)
  }
  function release(b: Body, f: Foot, span: number, lift = 0) {
    // No foot stays up longer than one step
    if (!f.planted && s.mode === 'step') span = min(span, 0.4 - f.aloft)
    f.planted = false
    f.u = 0
    f.span = max(0.07, span)
    f.lift = lift
    f.raise = 0
    f.aside = 0
    f.skim = 0
    f.tuck = 0
    f.aim = f.fromFloor
    f.fromPitch = f.pitch
    f.fromFloor = footing(b, f.ankle.x, f.ankle.z)
    f.fromRise = f.ankle.y - f.fromFloor
    f.back = local(b, f.ankle).z
    if (s.mode === 'cycle') {
      f.from = local(b, f.ankle)
      f.drift = turn(b, { x: f.vel.x - b.vx, y: f.vel.y, z: f.vel.z - b.vz })
    } else {
      f.from = { ...f.ankle }
      f.drift = { ...f.vel }
    }
  }

  function rest(b: Body, f: Foot, yaw: number) {
    const z = f.side === s.lead ? 0.05 : -0.04
    const x = f.side * restX
    return { x: x * cos(yaw) + z * sin(yaw), z: z * cos(yaw) - x * sin(yaw) }
  }

  function enterCycle(b: Body, g: Gait) {
    s.mode = 'cycle'
    const [l, r] = s.feet
    const both = !l.planted && !r.planted
    const swinging = both ? (l.aloft < r.aloft ? l : r) : !l.planted ? l : !r.planted ? r : null
    if (both) release(b, swinging === l ? r : l, 0.07 / g.rate, 0.93)
    let left: number
    if (swinging) {
      // Finish the step that is already in the air. Starting it over would leave the foot
      // hanging for as long as someone keeps tapping. One still behind has time to pass.
      const other = swinging === l ? r : l
      const behind = local(b, other.ankle).z - local(b, swinging.ankle).z
      const done = min(clamp(0.8 - behind * 1.2, 0.2, 0.8), swinging.u * 0.85)
      const t = min(
        0.95,
        max(lerp(g.stance, 1, done), 1 - g.rate * max(0.08, 0.46 - swinging.aloft)),
      )
      swinging.pitch = clamp(swinging.pitch, -1, 1.5)
      release(b, swinging, (1 - t) / g.rate, t)
      left = swinging === l ? t : t - 0.5
    } else {
      // Both down: whichever foot trails the direction of travel leaves now
      const along = (f: Foot) => (f.at.x - b.x) * sin(b.heading) + (f.at.z - b.z) * cos(b.heading)
      left = along(l) < along(r) ? g.stance - 0.015 : g.stance - 0.515
    }
    s.phase = ((left % 1) + 1) % 1
    joinStride(b)
  }
  function joinStride(b: Body) {
    sampleGait(s.v, s.phase, s.stride)
    s.feet.forEach((f, i) => {
      if (f.planted) return
      const m = captured(b, s.stride, i)
      f.from = { x: f.from.x - m.x, y: f.fromRise - m.y, z: f.from.z - m.z }
      f.fromPitch = f.pitch - s.stride.legs[i].pitch
    })
  }

  const finishing = (b: Body) =>
    s.tapping > 0 && s.idle < 0.2 && b.speed > 1.2
      ? true
      : b.speed < 3.6 && s.feet.some((f) => !f.planted) && !s.feet.some((f) => f.strain)
  const probe = blank()
  // Captured ankle for a foot, turned to the direction of travel. Short strides scale it down.
  function captured(b: Body, sample: ReturnType<typeof blank>, i: number): P {
    const a = sample.legs[i].ankle
    const size = gait(s.v).stretch
    const slip = wrap(b.heading - b.yaw)
    const x = lerp(s.feet[i].side * 0.1, a.x, min(1, size)),
      // Short steps downhill, landing under the body on a bent knee
      z = a.z * size * (a.z > 0 ? 1 - 0.22 * s.down : 1)
    // Step the way he is going. In a steady turn both feet run in lanes along that line, so they
    // pass side by side. Far off it, as in a pivot, never step across the other leg.
    const over = z * sin(slip)
    const shy = lerp(1, 0.25, smooth(abs(slip), 0.25, 0.6))
    return {
      x: x * cos(slip) + over * (over * s.feet[i].side < 0 ? shy : 1),
      y: lerp(ankle, a.y, min(1, size)),
      z: z * cos(slip) - x * sin(slip),
    }
  }
  function cycleFeet(b: Body, g: Gait, dt: number) {
    // Quick first steps: cadence rises while accelerating hard
    const drive = clamp(s.az / 24, 0, 1) * (1 - smooth(b.speed, 2, 4.2))
    let rate = g.rate * (1 + 0.3 * drive) * (1 + 0.1 * abs(b.grade))
    // Stopping: the step in the air comes down promptly
    if (!b.wants && (b.speed < 1.8 || s.tapping <= 0)) rate = max(rate, (1 - g.stance) / 0.24)
    s.phase = (s.phase + rate * dt) % 1
    sampleGait(s.v, s.phase, s.stride)
    // His height with the stair edges smoothed out, as the hips will have it this tick
    const ride = b.y + (s.stepOffset - b.hop) * exp(-dt * 13)
    const slip = wrap(b.heading - b.yaw)
    const dir = { x: sin(slip), z: cos(slip) }
    s.feet.forEach((f, i) => {
      const t = (s.phase + (f.side < 0 ? 0.5 : 0)) % 1
      const model = s.stride.legs[i]
      if (f.planted) {
        const p = local(b, f.at)
        const behind = -(p.x * dir.x + p.z * dir.z)
        const other = s.feet[1 - i]
        const due =
          (t >= g.stance || (f.strain && t > g.stance * 0.6)) &&
          t < 0.97 &&
          f.since > 0.03 &&
          // Below a jog one foot is always down
          (other.planted || ((b.wants || s.tapping > 0) && b.speed > 3.2))
        if (due || (behind > 0.58 && f.since > 0.05) || (behind < -0.45 && other.planted)) {
          release(b, f, (1 - t) / rate, t)
          // What separates the real foot from the captured one fades out over the swing
          const m = captured(b, s.stride, i)
          sampleGait(s.v, s.phase + 0.01, probe)
          const ahead = captured(b, probe, i)
          f.drift = {
            x: f.drift.x - ((ahead.x - m.x) / 0.01) * rate,
            y: f.drift.y - ((ahead.y - m.y) / 0.01) * rate,
            z: f.drift.z - ((ahead.z - m.z) / 0.01) * rate,
          }
          f.from = { x: f.from.x - m.x, y: f.fromRise - m.y, z: f.from.z - m.z }
          f.fromPitch = f.pitch - model.pitch
        } else {
          // Heel first, then flat, then up over the toes, as captured
          const model0 = t > 0.9 ? 0 : clamp(model.pitch, -0.45, 1.1)
          const goal = f.need > 0 ? max(model0, f.need) : model0
          f.pitch += clamp(goal - f.pitch, -20 * dt, 20 * dt)
        }
        return
      }
      f.u += (rate * dt) / max(0.05, 1 - f.lift)
      const u = min(1, f.u)
      const span = (1 - f.lift) / rate
      const m = captured(b, s.stride, i)
      const k = span * 0.6
      const fade = min(1, u / 0.8)
      const trail = m.z + hermite(f.from.z, clamp(f.drift.z * k, -0.35, 0.35), 0, 0, fade)
      // A hard push leaves the leg long behind. Fold it through instead of flinging it back.
      const body = {
        x: m.x + hermite(f.from.x, clamp(f.drift.x * k, -0.25, 0.25), 0, 0, fade),
        y: 0,
        z: ease(trail, lerp(min(f.back, -0.6), -0.6, smooth(u, 0, 0.22))),
      }
      // In a turn the free leg folds in low and passes under the hip. Left long it would swing
      // round with the body like a door.
      const wide = max(smooth(abs(b.yawRate), hard, 8), smooth(f.side * body.x, 0.17, 0.3))
      f.tuck = damp(f.tuck, max(f.tuck * 0.98, min(1, wide)), 32, dt)
      const tuck = f.tuck * smooth(u, 0, 0.2) * (1 - smooth(u, 0.5, 0.92))
      body.x = lerp(body.x, f.side * 0.1 + body.z * sin(slip), tuck * 0.8)
      body.z = lerp(body.z, max(body.z, -0.2), tuck * 0.7)
      const here = world(b, body)
      f.pitch = clamp(model.pitch + f.fromPitch * (1 - smooth(u, 0, 0.6)), -0.5, 2.8)
      const left = (1 - u) * span
      const under = tread(b, here.x + b.vx * left * u, here.z + b.vz * left * u, f.yaw)
      f.aim = damp(f.aim, under, lerp(26, 60, smooth(u, 0.65, 0.9)), dt)
      // The spot can turn out to be a step lower at the last moment. Reach down for it quickly
      // but never fall to it.
      const land = max(f.aim, lerp(f.aim, under, smooth(u, 0.75, 1)))
      const rise = m.y + hermite(f.from.y, clamp(f.drift.y * k, -0.12, 0.12), 0, 0, fade)
      // Downhill the ground he left is above him and the ground ahead is below. Carry the foot
      // level with the body between the two, or it is flung up behind and stabs down in front.
      const level = lerp(
        lerp(f.fromFloor, min(f.fromFloor, ride), smooth(u, 0, 0.3)),
        land,
        smooth(u, 0.62, 1),
      )
      const base = lerp(lerp(f.fromFloor, land, smooth(u, 0, 0.8)), level, min(1, s.down * 1.9))
      let y = base + lerp(rise, roll(f.pitch).y, smooth(u, 0.9, 1))
      y = lerp(y, min(y, ride + 0.3), tuck * 0.8)
      // Clear a lip before crossing it
      const reach = footing(b, here.x, here.z)
      const toeAhead = footing(b, here.x + sin(b.yaw) * 0.16, here.z + cos(b.yaw) * 0.16)
      const clear =
        max(reach, toeAhead) + min(roll(f.pitch).y, ankle + 0.05) + 0.02 * sin(Math.PI * u)
      // Folded up behind on a descent, the toes hang down over ground that is higher there
      const dip = f.pitch + Math.atan(max(0, -b.grade)) * (1 - smooth(u, 0, 0.35))
      const hang = 0.17 * cos(dip)
      const toes =
        footing(b, here.x + sin(b.yaw) * hang, here.z + cos(b.yaw) * hang) +
        0.17 * max(0, sin(dip)) +
        0.03
      const extra =
        max(0, clear - y, (toes - y) * s.down * (1 - smooth(u, 0.2, 0.42))) *
        smooth(u, 0, lerp(0.2, 0.08, s.down))
      f.raise = damp(f.raise, extra, extra > f.raise ? 70 : 22, dt)
      y += f.raise * (1 - smooth(u, 0.85, 1))
      // Coming down onto a descent, meet the ground here and not the lower ground ahead
      const meet = reach + min(roll(f.pitch).y, ankle + 0.05) + 0.012
      // Past the nose of a step that lift eases off, or the foot would drop over the edge
      const held = max(0, meet - y) * s.down * smooth(u, 0.6, 0.8)
      f.skim = held > f.skim ? held : damp(f.skim, held, 32, dt)
      y += f.skim * (1 - smooth(u, 0.93, 1)) + held * smooth(u, 0.93, 1)
      // Never fold the heel up past the hip, even while the body catches up on stairs
      y = min(y, max(clear, ride + 0.72))
      f.ankle = { x: here.x, y, z: here.z }
      f.yaw += wrap(b.yaw + model.yaw - f.yaw) * twist(u, (rate * dt) / max(0.05, 1 - f.lift))
      part(b, f, dt)
      if (u >= 1) {
        plant(b, f)
        s.lead = f.side
      }
    })
  }

  // Steer a swinging foot round the other leg when it would pass through it. The detour comes
  // and goes gently: a foot that dodges and springs back looks as if it hit something.
  function part(b: Body, f: Foot, dt: number) {
    const other = s.feet[f.side === 1 ? 1 : 0]
    const p = local(b, f.ankle),
      o = local(b, other.ankle)
    // Out of a pivot the feet keep to their own sides however far apart they are
    const near = max(1 - smooth(abs(p.z - o.z), 0.14, 0.42), smooth(s.pivot, 0, 0.5))
    const need = 0.09 + 0.06 * smooth(abs(b.yawRate), hard, 8)
    const push = clamp(need - f.side * (p.x - o.x), 0, 0.32) * near
    const quick = lerp(45, 110, smooth(abs(b.yawRate), hard, 8))
    f.aside = damp(f.aside, push, push > f.aside ? quick : 12, dt)
    if (f.aside < 1e-4) return
    const at = world(b, { x: p.x + f.side * f.aside, y: 0, z: p.z })
    f.ankle.x = at.x
    f.ankle.z = at.z
  }

  // Time-based steps for stopping, skidding, landing and shuffling round on the spot.
  function stepFeet(b: Body, dt: number) {
    const decel = max(b.decel, 12)
    const [l, r] = s.feet
    const dx = sin(b.heading),
      dz = cos(b.heading)
    const goal = (f: Foot, ahead: number) => {
      const t = min(ahead, b.speed / decel)
      const run = b.speed * t - 0.5 * decel * t * t
      const left = max(0, b.speed - decel * ahead)
      const brake = f.side === s.brakeFoot
      const reach = run + min(0.29, left * 0.07 + (brake ? 0.27 * smooth(b.speed, 0.6, 4) : 0))
      const facing = b.skid ? b.yaw : b.goalYaw
      const o = rest(b, f, facing)
      if (b.skid) {
        // The braking foot lands ahead and side-on. The other drops in behind it, already
        // pointing the way out. Left and right are laid out for the facing after the turn,
        // so the legs never have to cross.
        const lead = f.side === s.skidSide
        const along = lead ? run + 0.3 : run - 0.2
        const side = f.side * (lead ? 0.09 : 0.12)
        return {
          x: b.x + dx * along + cos(b.exit) * side,
          z: b.z + dz * along - sin(b.exit) * side,
          yaw: b.yaw + b.spin * (lead ? 0.7 : 0.5),
        }
      }
      return { x: b.x + dx * reach + o.x, z: b.z + dz * reach + o.z, yaw: facing + f.side * 0.28 }
    }
    const error = (f: Foot) => {
      const g = goal(f, 0.12)
      return hypot(g.x - f.at.x, g.z - f.at.z) + 0.2 * max(0, abs(wrap(g.yaw - f.yaw)) - 0.25)
    }
    const quick = smooth(b.speed, 0.5, 4)
    const stretch = (f: Foot) => hypot(f.at.x - b.x, f.at.z - b.z)
    const start = (f: Foot) => {
      release(b, f, b.skid ? 0.12 : lerp(0.23, 0.135, max(quick, smooth(abs(b.yawRate), 1, 6))))
    }
    // Too fast to stop in one step: the shoes skid along ahead of the body
    if (b.skid)
      for (const f of s.feet) {
        if (!f.planted) continue
        const along = (f.at.x - b.x) * dx + (f.at.z - b.z) * dz
        const keep = f.side === s.skidSide ? 0.04 : -0.36
        const go = b.speed * smooth(keep + 0.12 - along, 0, 0.12) * dt
        if (go <= 0) continue
        f.at.x += dx * go
        f.at.z += dz * go
        f.at.y = tread(b, f.at.x, f.at.z, f.yaw)
        f.normal = normalAt(f.at.x, f.at.z)
      }
    if (b.skid && l.planted !== r.planted) {
      // Braced. The free foot finds its place and the brace holds.
    } else if (l.planted && r.planted) {
      const [a, c] = [error(l), error(r)]
      const f = a > c ? l : r
      const settled = b.speed < 0.05 && abs(b.yawRate) < 0.4
      // Stand on the step he just took. Only a poor stance is tidied up, after a moment, and
      // never by picking the same foot straight up again.
      const slack = settled ? (s.idle > 0.4 ? 0.1 : 0.2) : 0.15
      const again = b.speed < 1.5 && abs(b.yawRate) < 1.5 && f.since < 0.3
      if (!b.skid && s.carry < 0.3 && !again && max(a, c) > slack && f.since > 0.03) start(f)
      // The trailing foot steps round first, never the brace
      if (b.skid) {
        const free = s.skidSide === 1 ? r : l
        if (error(free) > 0.15) start(free)
      }
    } else {
      const f = l.planted ? l : r.planted ? r : null
      const o = l.planted ? r : l
      if (
        f &&
        f.since > 0.04 &&
        (stretch(f) > 0.52 || (b.speed > 0.8 && !b.skid && o.u > 0.7 && error(f) > 0.2))
      )
        start(f)
    }
    for (const f of s.feet) {
      if (f.planted) {
        const p = local(b, f.at)
        const back = max(0, -p.z)
        const lifted = max(f.need, smooth(back, 0.16, 0.5) * 0.7)
        f.pitch = damp(f.pitch, lifted, f.pitch < 0 ? 26 : 20, dt)
        continue
      }
      f.u += dt / f.span
      const u = min(1, f.u)
      const g = goal(f, (1 - u) * f.span)
      const contact = b.speed > 1.5 ? (b.skid ? -0.24 : -0.16) : 0
      const re = roll(contact)
      const gx = g.x + sin(g.yaw) * re.z,
        gz = g.z + cos(g.yaw) * re.z
      const k = f.span * 0.7
      const x = hermite(f.from.x, clamp(f.drift.x * k, -0.7, 0.7), gx, 0, u),
        z = hermite(f.from.z, clamp(f.drift.z * k, -0.7, 0.7), gz, 0, u)
      const floor = tread(b, gx, gz, g.yaw)
      const far = hypot(gx - f.from.x, gz - f.from.z)
      // A step redirected in the air is up already, and a hurried one has no time to climb
      const up = clamp((f.from.y - floor - ankle) / 0.13, 0, 1)
      const arc =
        sin(Math.PI * u) ** 2 * min(0.13, 0.025 + 0.16 * far) * (1 - up) * min(1, f.span / 0.16)
      const rise = hermite(f.from.y, clamp(f.drift.y * k, -0.12, 0.12), floor + re.y, 0, u) + arc
      f.ankle = { x, y: max(rise, footing(b, x, z) + ankle * 0.96), z }
      f.pitch = curve(u, [
        [0, f.fromPitch],
        [0.35, max(f.fromPitch * 0.7, min(0.55, far * 1.1))],
        [0.8, contact * 0.8],
        [1, contact],
      ])
      f.yaw += wrap(g.yaw - f.yaw) * twist(u, dt / f.span)
      part(b, f, dt)
      if (u >= 1) {
        plant(b, f)
        const o = f === l ? r : l
        // Stand on the stance the stop produced instead of shuffling back to a default
        if (b.speed > 0.3 || b.skid) {
          const a = local(b, f.at).z,
            c = local(b, o.at).z
          s.lead = a > c ? f.side : o.side
        }
        s.brakeFoot = 0
      }
    }
  }

  function airFeet(b: Body, dt: number) {
    const moving = smooth(b.speed, 0.8, 4)
    const up = smooth(b.vy, -2.5, 4.5)
    const floor = heightAt(b.x, b.z)
    const gap = max(0, b.y - floor)
    const eta = (b.vy + sqrt(b.vy * b.vy + 62 * gap)) / 31
    const reach = b.vy < 1 ? 1 - smooth(eta, 0.03, 0.2) : 0
    const slip = wrap(b.heading - b.yaw)
    for (const f of s.feet) {
      const lead = f.side === s.lead
      // Ankle targets in body space: a driven knee and a trailing leg, then both reach
      const m = lead
        ? { y: lerp(0.2, 0.5, up), z: lerp(0.27, 0.23, up), p: lerp(0.05, 0.42, up) }
        : { y: lerp(0.33, 0.24, up), z: lerp(-0.3, -0.46, up), p: lerp(0.9, 1.25, up) }
      const st = lead
        ? { y: lerp(0.17, 0.33, up), z: lerp(0.07, 0.12, up), p: lerp(0.35, 0.6, up) }
        : { y: lerp(0.22, 0.25, up), z: lerp(-0.06, -0.03, up), p: lerp(0.5, 0.75, up) }
      let y = lerp(st.y, m.y, moving),
        z = lerp(st.z, m.z, moving),
        p = lerp(st.p, m.p, moving)
      const x = f.side * lerp(0.115, 0.085, moving)
      if (lead) {
        y = lerp(y, ankle + 0.005, reach)
        z = lerp(z, lerp(0.09, 0.26, moving), reach)
        p = lerp(p, lerp(0.2, -0.08, moving), reach)
      } else {
        y = lerp(y, lerp(ankle + 0.02, 0.3, moving), reach)
        z = lerp(z, lerp(-0.08, -0.36, moving), reach)
        p = lerp(p, lerp(0.25, 1, moving), reach)
      }
      const goal = { x: x + z * sin(slip) * 0.6, y, z }
      const q = f.hang,
        rel = f.hangVel
      // The push-off foot peels away late. The knee snaps up.
      const w = (lead ? 24 : 17) + 12 * reach
      for (const a of ['x', 'y', 'z'] as const) {
        rel[a] += (w * w * (goal[a] - q[a]) - 2 * 0.95 * w * rel[a]) * dt
        q[a] += rel[a] * dt
      }
      const h = world(b, q)
      const low = heightAt(h.x, h.z) + ankle * 0.98
      // Rest on ground the leg could step onto, but never get left behind on a ledge
      if (h.y < low && low - b.y < 0.5) {
        h.y = low
        q.y = low - b.y
        rel.y = max(0, rel.y)
      }
      f.ankle = h
      f.pitch = damp(f.pitch, p, lead ? 16 : 13, dt)
      f.yaw += wrap(b.yaw + f.side * 0.08 - f.yaw) * (1 - exp(-dt * 16))
    }
  }

  // --- update -------------------------------------------------------------
  function reset(b: Body) {
    s = make()
    for (const f of s.feet) {
      const o = rest(b, f, b.yaw)
      f.yaw = b.yaw + f.side * 0.28
      f.at = { x: b.x + o.x, y: heightAt(b.x + o.x, b.z + o.z), z: b.z + o.z }
      f.normal = normalAt(f.at.x, f.at.z)
      settle(f, 0)
    }
  }

  function tick(b: Body, dt: number) {
    s.time += dt
    s.v = damp(s.v, b.speed, b.speed > s.v ? 26 : 34, dt)
    const g = gait(s.v)
    const old = s.feet.map((f) => ({ ...f.ankle }))
    for (const f of s.feet) {
      f.since += dt
      if (!f.planted) f.aloft += dt
    }

    // Pressing again before he has stopped is tapping: run on through the gaps
    if (b.wants && !s.wanted && b.speed > 0.4 && s.idle < 0.25) s.tapping = 0.45
    s.tapping = max(0, s.tapping - dt)
    s.idle = b.wants ? 0 : s.idle + dt
    s.wanted = b.wants
    // Acceleration as the body feels it
    const acc = turn(b, { x: (b.vx - s.lastVx) / dt, y: 0, z: (b.vz - s.lastVz) / dt })
    s.lastVx = b.vx
    s.lastVz = b.vz
    s.ax = damp(s.ax, clamp(acc.x, -45, 45), 26, dt)
    s.az = damp(s.az, clamp(acc.z, -45, 45), 48, dt)

    if (b.landed) {
      s.squash.v -= min(9, b.landed) * 0.62 + max(0, b.landed - 9) * 0.5
      s.armLag.v -= b.landed * 0.55
      s.spread.v += b.landed * 0.1 + max(0, b.landed - 10) * 0.3
      s.nod.v += b.landed * 0.2
      const lead = s.feet[s.lead === 1 ? 0 : 1],
        other = s.feet[s.lead === 1 ? 1 : 0]
      s.mode = 'step'
      lead.pitch = clamp(lead.pitch, -0.2, 0.5)
      plant(b, lead)
      if (b.speed > 1.2 && b.wants) {
        // The landing foot has just made contact, so its partner is mid-swing
        const t = max(0.52, g.stance)
        s.mode = 'cycle'
        release(b, other, (1 - t) / g.rate, t)
        s.phase = (((s.lead === 1 ? t - 0.5 : t) % 1) + 1) % 1
        joinStride(b)
      } else {
        other.vel = { x: b.vx, y: 0, z: b.vz }
        if (other.ankle.y - heightAt(other.ankle.x, other.ankle.z) < ankle + 0.05) plant(b, other)
        else release(b, other, 0.1)
      }
    }
    // Facing the wrong way at a standstill: come round on both feet first, then stride off
    const swivel = b.speed < 1.6 && abs(wrap(b.goalYaw - b.yaw)) > 0.5 && b.push <= 0
    if (!b.grounded && s.mode !== 'air') {
      const [l, r] = s.feet
      // The free leg becomes the driving knee
      if (l.planted !== r.planted) s.lead = l.planted ? -1 : 1
      else s.lead = local(b, l.ankle).z > local(b, r.ankle).z ? 1 : -1
      for (const f of s.feet) {
        // The body has already moved this tick and the feet have not. Start from where they stood
        // to each other, or that tick counts twice and the free foot is thrown down.
        f.hang = local(b, {
          x: f.ankle.x + b.vx * dt,
          y: f.ankle.y + b.vy * dt,
          z: f.ankle.z + b.vz * dt,
        })
        // In a jump the legs keep all the speed they had
        const keep = b.jumped ? 1 : 0.5
        f.hangVel = turn(b, {
          x: (f.vel.x - b.vx) * keep,
          y: ((f.planted ? 0 : f.vel.y) - b.vy) * keep,
          z: (f.vel.z - b.vz) * keep,
        })
        f.planted = false
      }
      s.mode = 'air'
      // The jump starts at once, but his weight is still on its way up: the hips lag a few
      // centimetres and the leg pushes off instead of being yanked from the ground
      if (b.jumped) s.keep.hip.vel.y -= b.vy * 0.8
      // The arms leave from where the run has them: ahead across from the driving knee
      const pace = smooth(b.speed, 0.8, 4)
      // Bouncing straight out of a landing they are already in motion, so let them be
      const fresh = s.air < 0.1
      s.leap = fresh ? pace : 0
      if (fresh) s.leadSoft = s.lead
      s.arms.forEach((w, i) => {
        if (!fresh) return
        const back = s.lead === (i ? -1 : 1)
        w.swing.x = lerp(0.1, back ? -0.95 : 0.4, pace)
        w.bend.x = 1
        w.open.x = 0.42
        w.swing.v = w.bend.v = w.open.v = 0
      })
      if (b.jumped) {
        s.squash.v += 1.5
        s.armLag.v += 1.5
      }
    } else if (b.grounded) {
      if (s.mode === 'step' && b.wants && !b.skid && b.speed > 0.12 && !swivel) enterCycle(b, g)
      // Letting go never abandons a step in the air. It lands, and then he stops. Otherwise
      // tapping a direction would keep restarting the same leg.
      // A reversal picks its brace whatever he was doing: between two keys he is already stopping.
      else if (b.skid ? !s.skidding : s.mode === 'cycle' && !b.wants && !finishing(b)) {
        s.mode = 'step'
        const [l, r] = s.feet
        let f = !l.planted ? l : !r.planted ? r : local(b, l.at).z < local(b, r.at).z ? l : r
        s.brakeFoot = b.speed > 1 ? f.side : 0
        if (b.skid) {
          s.skidSide = b.spin < 0 ? 1 : -1
          const brace = s.skidSide === 1 ? l : r,
            free = brace === l ? r : l
          if (!brace.planted || local(b, brace.at).z < stopping(b) - 0.05)
            release(b, brace, clamp(brace.planted ? 0.12 : (1 - brace.u) * 0.24, 0.07, 0.14))
          if (!free.planted) release(b, free, 0.2)
        } else {
          // Redirect the step in progress so it lands where the weight will be. It passes the
          // standing foot and becomes the front one, so the next step belongs to the other leg.
          if (!f.planted) s.lead = f.side
          const left = f.planted ? 1 : 1 - f.u
          const other = f === l ? r : l
          const span = lerp(0.2, 0.13, smooth(b.speed, 1, 5))
          if (b.speed > 0.4 || !f.planted) release(b, f, max(0.075, min(span, left * 0.4)))
          if (!other.planted) release(b, other, min(span + 0.09, max(0.1, (1 - other.u) * 0.32)))
        }
      }
    }

    s.skidding = b.skid
    if (s.mode === 'cycle') cycleFeet(b, g, dt)
    else if (s.mode === 'step') stepFeet(b, dt)
    else airFeet(b, dt)

    // Whipping round from a standstill, the feet go round with the body, up on the balls. A
    // shoe left behind would end up crossed under him with its ankle bent over.
    s.carry =
      // Pushing out of a reversal the braced foot stays put and he turns over it
      s.mode === 'air' || b.skid || b.push > 0
        ? 0
        : smooth(abs(b.yawRate), 1.5, 4) * (1 - smooth(b.speed, 1.6, 3.2))
    if (s.carry > 0)
      for (const f of s.feet) {
        if (!f.planted) continue
        const a = b.yawRate * dt * s.carry
        const x = f.at.x - b.x,
          z = f.at.z - b.z
        f.at.x = b.x + x * cos(a) + z * sin(a)
        f.at.z = b.z + z * cos(a) - x * sin(a)
        f.at.y = tread(b, f.at.x, f.at.z, f.yaw)
        f.yaw += a
        f.pitch = damp(f.pitch, max(f.pitch, 0.32), 30 * s.carry, dt)
      }
    // A planted foot can only twist so far before it pivots on the ball
    for (const f of s.feet) {
      const rel = wrap(f.yaw - b.yaw)
      if (!f.planted) {
        // In the air nothing holds the shoe back, so it comes round with the leg
        const free = lerp(0.55, 0.1, smooth(f.u, 0, 0.25) * (1 - smooth(f.u, 0.6, 0.95)))
        if (abs(rel) > free) f.yaw -= (abs(rel) - free) * Math.sign(rel) * (1 - exp(-dt * 30))
        continue
      }
      // Standing or shuffling round, the shoes swivel with the body
      const free = lerp(0.36, 0.65, smooth(b.speed, 0.8, 3))
      if (abs(rel) > free) {
        const over = (abs(rel) - free) * Math.sign(rel) * (1 - exp(-dt * 40))
        const x = f.at.x + sin(f.yaw) * ball,
          z = f.at.z + cos(f.yaw) * ball
        f.yaw -= over
        f.at.x = x - sin(f.yaw) * ball
        f.at.z = z - cos(f.yaw) * ball
        f.pitch = max(f.pitch, min(0.35, abs(over) * 6))
      }
      settle(f, f.pitch)
    }
    s.feet.forEach((f, i) => {
      f.vel.x = (f.ankle.x - old[i].x) / dt
      f.vel.y = (f.ankle.y - old[i].y) / dt
      f.vel.z = (f.ankle.z - old[i].z) / dt
    })

    // The controller turns a reversal round whichever foot lands next, unless one is already
    // down far enough ahead to stop over
    const [fl, fr] = s.feet
    const ahead = [fl, fr].map((f) => (f.planted ? local(b, f.at).z : -1) - stopping(b))
    b.nextFoot =
      max(...ahead) > 0
        ? ahead[0] > ahead[1]
          ? 1
          : -1
        : fl.planted && fr.planted
          ? local(b, fl.ankle).z < local(b, fr.ankle).z
            ? 1
            : -1
          : !fl.planted && !fr.planted
            ? fl.u > fr.u
              ? 1
              : -1
            : fl.planted
              ? -1
              : 1
    b.braced = b.skid && (s.skidSide === 1 ? fl : fr).planted

    // Weights and body springs
    const cyc = s.mode === 'cycle'
    s.cycle = damp(s.cycle, cyc ? smooth(b.speed, 0, 1) : 0, cyc ? 16 : 13, dt)
    s.leadSoft = damp(s.leadSoft, s.lead, s.air < 0.2 ? 60 : 14, dt)
    s.air = damp(s.air, s.mode === 'air' ? 1 : 0, s.mode === 'air' ? 17 : 15, dt)
    if (!b.grounded) s.vy = b.vy
    s.fall = damp(s.fall, b.grounded ? 0 : smooth(-b.vy, 9.8, 13), b.grounded ? 14 : 9, dt)
    s.skid = damp(s.skid, b.skid ? 1 : 0, b.skid ? 24 : 9, dt)
    s.pivot = damp(s.pivot, b.skid || b.push > 0 ? 1 : 0, b.skid ? 24 : 9, dt)
    s.brake = damp(s.brake, b.grounded && !b.wants ? smooth(b.speed, 0.8, 5) : 0, 18, dt)
    s.down = damp(s.down, b.grounded ? smooth(-b.grade, 0.03, 0.55) : 0, 12, dt)
    s.still = damp(s.still, b.speed < 0.05 && b.grounded ? 1 : 0, 3, dt)
    s.stepOffset = (s.stepOffset - (b.grounded ? b.hop : 0)) * exp(-dt * 13)
    // Lean for the climb, but back only on a real incline. A stair tread is level, so he stays
    // over his feet. Standing still he is upright whatever the ground does.
    const going = b.grounded ? smooth(b.speed, 0.1, 1) : 0
    s.incline = damp(s.incline, incline(b), 14, dt)
    s.slope = damp(
      s.slope,
      going * (b.grade > 0 ? b.grade : max(b.grade, min(0, s.incline))),
      14,
      dt,
    )
    const slope = s.slope
    s.pitch.to(
      clamp(s.az * (s.az > 0 ? 0.0145 : 0.0115), -0.42, 0.27) *
        (b.grounded ? 1 : 0.35) *
        (s.tapping > 0 ? 0.55 : 1) +
        slope * (slope > 0 ? 0.36 : 0.2),
      dt,
    )
    // Side-on in a reversal the braking is not a corner, and a lean would outlast the turn
    const corner = b.skid || b.push > 0 ? 0.3 : 1
    s.bank.to(clamp(-s.ax * 0.017, -0.3, 0.3) * corner, dt)
    s.curve.to(
      clamp(b.yawRate / 3.2, -1, 1) * smooth(b.speed, 1.5, 4.2) * (b.grounded ? corner : 0),
      dt,
    )
    s.twist.to(clamp(b.yawRate * 0.035, -0.45, 0.45), dt)
    s.squash.to(0, dt)
    s.squash.x = max(-0.36, s.squash.x)
    const gaze = b.wants || b.skid ? wrap(b.goalYaw - b.yaw) : 0
    s.look.to(clamp(gaze, -0.95, 0.95), dt)
    s.nod.to(0, dt)
    s.armLag.to(clamp(-s.az * 0.0055, -0.2, 0.3), dt)
    s.spread.to(0.35 * s.skid + 0.16 * s.brake + min(0.25, abs(s.bank.x) * 0.6), dt)
    s.reach.to(s.air, dt)
    s.swayX.to(s.still * (0.018 * sin(s.time * 0.62) + 0.007 * sin(s.time * 1.31)), dt)
    pose(b, g, dt)
  }

  // --- pose ---------------------------------------------------------------
  const euler = new Euler(),
    q = new Quaternion(),
    inv = new Quaternion()
  const qHips = new Quaternion(),
    qSpine = new Quaternion(),
    qSpine1 = new Quaternion(),
    qChest = new Quaternion(),
    qNeck = new Quaternion(),
    qThigh = new Quaternion(),
    qShin = new Quaternion(),
    qFoot = new Quaternion(),
    qArm = new Quaternion(),
    qBase = new Quaternion(),
    qYaw = new Quaternion()
  const E = (out: Quaternion, x: number, y: number, z: number) =>
    out.setFromEuler(euler.set(x, y, z, 'YXZ'))
  // Orient a bone in character space, whatever its parent is doing
  const place = (o: Bone, parent: Quaternion, target: Quaternion) =>
    o.quaternion.copy(inv.copy(parent).invert()).multiply(target)

  const m4 = new Matrix4(),
    X = new Vector3(),
    Y = new Vector3(),
    Z = new Vector3()
  function basis(out: Quaternion, dir: Vector3, pole: Vector3) {
    Y.copy(dir).normalize().negate()
    Z.copy(pole).addScaledVector(Y, -pole.dot(Y)).normalize()
    X.crossVectors(Y, Z)
    return out.setFromRotationMatrix(m4.makeBasis(X, Y, Z))
  }
  const forward = new Vector3(0, 0, 1)
  const bind = limbs.map((o) => ({
    thigh: basis(new Quaternion(), o.shin.position.clone(), forward).invert(),
    shin: basis(new Quaternion(), o.foot.position.clone(), forward).invert(),
  }))
  const H = new Vector3(),
    A = new Vector3(),
    K = new Vector3(),
    D = new Vector3(),
    pole = new Vector3()

  function pose(b: Body, g: Gait, dt: number) {
    const c = s.cycle * (1 - s.air),
      run = g.run
    const air = s.air
    const moving = smooth(b.speed, 0.8, 4)
    const rising = smooth(s.vy, -2, 5)
    const lead = s.leadSoft
    const breath = sin(s.time * 1.75)

    const stride = s.stride
    let hy = lerp(0.819 + 0.0025 * breath, lerp(0.842, stride.hip.y, clamp(s.v / 1.35, 0.3, 1)), c)
    // Downhill he stays low and lets the knees soak it up instead of bounding
    hy -= c * s.down * (0.02 + 0.6 * max(0, hy - 0.74))
    // A longer stride than the captured one needs a slightly lower pelvis to reach
    hy -= c * (0.006 + 0.16 * max(0, g.stretch - 1))
    hy = lerp(hy, 0.842, air)
    hy +=
      s.squash.x -
      0.125 * s.skid -
      0.05 * s.brake -
      0.045 * abs(b.grade) * smooth(b.speed, 0.1, 1) * (1 - air) -
      0.03 * abs(s.bank.x)
    const hx0 = stride.hip.x * c + s.swayX.x - s.bank.x * 0.5
    const hz0 =
      lerp(-0.012, stride.hip.z, c) + s.pitch.x * 0.24 + s.squash.x * 0.22 - 0.05 * air * moving
    const at = s.keep.hip.apply(va.set(hx0, hy, hz0), dt)
    const hx = at.x,
      hz = at.z
    // This one cancels a jump of the body itself, tick for tick, so it stays out of that
    hy = at.y + s.stepOffset * (1 - air) * (1 - air)
    const airLean = air * (lerp(0.06, 0.2, moving) - 0.12 * rising)
    // Lean the body adds on top of the stride: effort, slopes, landings, braking
    const extra = s.pitch.x - s.squash.x * 1.7 + 0.1 * s.skid
    // At ease the chest is open and carried a little back
    const tilt = 0.03 - 0.1 * s.still + extra + airLean

    const pelvisTurn = -air * lead * 0.2 * moving - 0.05 * s.lead * s.still
    const pelvisRoll = -s.swayX.x * 1.6
    E(qHips, 0.02 + tilt * 0.42, pelvisTurn + s.twist.x * 0.2, pelvisRoll + s.bank.x * 0.7)

    // Ribs answer the pelvis a little late, shoulders later still
    const ribs = air * lead * lerp(-0.14, 0.34, smooth(s.vy, -9, 5)) * moving
    const chestTurn = ribs + s.twist.x + s.look.x * 0.3
    const chestRoll = s.bank.x - pelvisRoll * 0.55
    E(
      qSpine,
      tilt * 0.62,
      lerp(pelvisTurn, chestTurn, 0.3),
      lerp(pelvisRoll + s.bank.x * 0.8, chestRoll, 0.35),
    )
    E(
      qSpine1,
      tilt * 0.84 + 0.02,
      lerp(pelvisTurn, chestTurn, 0.65),
      lerp(pelvisRoll + s.bank.x * 0.9, chestRoll, 0.7),
    )
    E(qChest, tilt + 0.03 + 0.012 * breath, chestTurn, chestRoll)
    // Eyes stay on the horizon and lead every turn
    const gazeX = 0.02 + tilt * 0.2 + s.nod.x + air * lerp(0.2, -0.08, rising)
    const glance = s.still * (0.16 * sin(s.time * 0.37) * smooth(sin(s.time * 0.21), 0.1, 0.7))
    const gazeY = s.look.x + chestTurn * 0.1 + glance
    E(qNeck, lerp(tilt, gazeX, 0.55), lerp(chestTurn, gazeY, 0.55), s.bank.x * 0.5)
    E(q, gazeX, gazeY, s.bank.x * 0.28)
    const qHead = q
    // Hand the trunk over to the captured stride, with the same extra lean, bank and twist
    const mix = (out: Quaternion, name: string, share: number, turnShare: number) => {
      E(
        qa,
        extra * share,
        s.twist.x * turnShare + s.look.x * 0.3 * max(0, turnShare - 0.2),
        s.bank.x * lerp(0.7, 1, share),
      )
      out.slerp(qb.copy(qa).multiply(stride.q[boneIndex[name]]), c)
    }
    mix(qHips, 'Hips', 0.42, 0.2)
    mix(qSpine, 'Spine', 0.62, 0.45)
    mix(qSpine1, 'Spine1', 0.84, 0.75)
    mix(qChest, 'Spine2', 1, 1)
    // The captured runner looks where they please. Keep the player's eyes on the way ahead.
    qNeck.slerp(qb.copy(qChest).slerp(qHead, 0.5), c)
    // Into the curve
    const curl = s.curve.x
    const round = (out: Quaternion, share: number, turn: number) =>
      out.premultiply(
        E(qa, abs(curl) * bend.chestPitch * share, curl * turn, -curl * bend.chestRoll * share),
      )
    round(qHips, 0, bend.pelvisTurn)
    round(qSpine, 0.3, lerp(bend.pelvisTurn, bend.chestTurn, 0.3))
    round(qSpine1, 0.65, lerp(bend.pelvisTurn, bend.chestTurn, 0.65))
    round(qChest, 1, bend.chestTurn)
    round(qNeck, bend.headRoll, bend.chestTurn * 0.7)
    s.keep.trunk.forEach((k, i) => k.apply([qHips, qSpine, qSpine1, qChest, qNeck, qHead][i], dt))
    hips.quaternion.copy(qHips)
    place(spine, qHips, qSpine)
    place(spine1, qSpine, qSpine1)
    place(chest, qSpine1, qChest)
    place(neck, qChest, qNeck)
    place(head, qNeck, qHead)

    // Legs. Find how far the pelvis must sink for each contact to stay in reach.
    qYaw.setFromAxisAngle(up, -b.yaw)
    let sink = 0
    const targets = s.feet.map((f, i) => {
      const a = local(b, f.ankle)
      const o = limbs[i]
      const joint = va.copy(o.thigh.position).applyQuaternion(qHips)
      const jx = hx + joint.x,
        jz = hz + joint.z,
        jy = hy + joint.y
      f.need = 0
      f.strain = false
      const short = (p: number) => {
        settle(f, p)
        Object.assign(a, local(b, f.ankle))
        return hypot(a.x - jx, a.y - jy, a.z - jz) > legReach && a.z < jz
      }
      // Out of leg while moving? Come up onto the ball of the foot, by exactly enough.
      // Standing still, the heel stays down and the pelvis gives instead.
      if (f.planted && b.speed > 0.3 && short(f.pitch)) {
        let low = max(0, f.pitch),
          high = min(1.15, low + (s.mode === 'cycle' ? 0.015 : 0.18))
        f.strain = short(high)
        if (f.strain) low = high
        else
          for (let k = 0; k < 8; k++) {
            const mid = (low + high) / 2
            if (short(mid)) low = mid
            else high = mid
          }
        f.need = f.pitch = high
        short(high)
      }
      const flat = hypot(a.x - jx, a.z - jz)
      const top = a.y + sqrt(max(0.05, legReach * legReach - flat * flat))
      const w = f.planted ? 1 : s.mode === 'air' ? 0 : smooth(f.u, 0.9, 1)
      sink = max(sink, (jy - top) * w)
      return a
    })
    s.drop = damp(s.drop, min(sink, 0.22), sink > s.drop ? 60 : 16, dt)
    hy -= s.drop
    hips.position.set(hx, hy, hz)

    limbs.forEach((o, i) => {
      const f = s.feet[i]
      const a = targets[i]
      H.copy(o.thigh.position).applyQuaternion(qHips).add(hips.position)
      A.set(a.x, a.y, a.z)
      D.subVectors(A, H)
      if (!f.planted) clear(D)
      // The knee eases into full stretch at push-off instead of slamming straight
      const soft = 0.001 + 0.03 * c,
        long = D.length() - (legReach - soft)
      const d = max(0.24, long > 0 ? legReach - soft * exp(-long / soft) : D.length())
      D.normalize()
      const toe = wrap(f.yaw - b.yaw)
      // A planted knee follows its shoe. A free one points where he is going.
      // Letting go of the ground hands over from one to the other without a flick.
      f.grip = f.planted ? 1 : damp(f.grip, 0, 24, dt)
      const out =
        lerp(clamp(toe, -0.35, 0.35) * 0.7, clamp(toe, -1, 1) * 0.9, f.grip) +
        o.side * (0.05 - 0.5 * s.squash.x)
      // The knee folds about the thigh's own side-to-side axis. That stays well defined however
      // tightly the leg folds or however far it swings.
      Z.set(cos(out), 0, -sin(out)).lerp(stride.legs[i].hinge, c * smooth(b.speed, 0.3, 0.9))
      pole.crossVectors(D, Z).normalize()
      const along = (thighLength ** 2 - shinLength ** 2 + d * d) / (2 * d)
      const outward = sqrt(max(0, thighLength ** 2 - along ** 2))
      K.copy(H).addScaledVector(D, along).addScaledVector(pole, outward)
      A.copy(H).addScaledVector(D, d)
      Z.subVectors(K, H)
      const bendPole = pole.clone()
      basis(qThigh, Z.clone(), bendPole).multiply(bind[i].thigh)
      basis(qShin, D.subVectors(A, K).clone(), bendPole).multiply(bind[i].shin)
      place(o.thigh, qHips, qThigh)
      place(o.shin, qThigh, qShin)
      if (f.planted) ground(f, qFoot).premultiply(qYaw)
      else {
        // The shoe leaves with the tilt of the slope and takes it up again to land
        const w = s.mode === 'cycle' ? max(smooth(f.u, 0.7, 1), 1 - smooth(f.u, 0, 0.35)) : 0
        const nn = normalAt(f.ankle.x, f.ankle.z)
        qFoot.setFromUnitVectors(up, n.set(nn.x * w, 1 - w + nn.y * w, nn.z * w).normalize())
        qFoot.multiply(qa.setFromAxisAngle(up, f.yaw)).premultiply(qYaw)
      }
      qFoot.multiply(qa.setFromAxisAngle(xAxis, f.pitch))
      if (!f.planted && s.mode === 'cycle') {
        // Folded up behind, the shoe belongs to the shin and not to the ground
        const side = o.side === 1 ? 'Left' : 'Right'
        const hold = smooth(f.u, 0.03, 0.22) * (1 - smooth(f.u, 0.62, 0.92)) * smooth(s.v, 1, 2.5)
        qa.copy(stride.q[boneIndex[side + 'Leg']]).invert()
        qa.multiply(stride.q[boneIndex[side + 'Foot']]).premultiply(qShin)
        qFoot.slerp(qa, hold)
      }
      place(o.foot, qShin, qFoot)
      f.bend = damp(f.bend, f.planted ? max(0, f.pitch) * 0.92 : 0, f.planted ? 70 : 24, dt)
      o.toe.quaternion.setFromAxisAngle(xAxis, -f.bend)
    })

    // Arms. Each one swings against its own leg, and the elbow trails the shoulder.
    limbs.forEach((o) => {
      let theta = -0.06 + 0.012 * breath,
        flex = 0.42,
        abd = 0.36 + 0.01 * breath,
        inward = 0.14
      const lift = 0.5 + 0.5 * o.side * lead
      // A leap is a runner's: the arm across from the driving knee punches up in front while the
      // other bends back. Then they swing past each other on the way down, so he lands in the
      // middle of a stroke. Upper arm, elbow and spread each trail the pose by their own weight.
      const sinking = -s.vy
      const leap = leaps[lift > 0.5 ? 'back' : 'front'],
        hop = hops[lift > 0.5 ? 'back' : 'front']
      const pose = (k: 'swing' | 'bend' | 'open') =>
        lerp(curve(sinking, hop[k]), curve(sinking, leap[k]), moving)
      const w = s.arms[o.side === 1 ? 0 : 1]
      // Only a real fall spreads them for balance, one higher than the other
      const wobble = 0.12 * sin(s.time * 8.5 + o.side) * s.fall
      const goal = {
        swing: lerp(pose('swing'), lerp(0.5, -0.1, lift), s.fall) + wobble,
        bend: lerp(pose('bend'), 0.7, s.fall),
        open: lerp(pose('open'), lerp(1, 0.75, lift), s.fall) + wobble,
      }
      for (const k of ['swing', 'bend', 'open'] as const) if (s.mode === 'air') w[k].to(goal[k], dt)
      // From the stride straight into the stroke, without passing through the arms at rest
      const share = max(min(1, air / max(0.001, 1 - c)), s.mode === 'air' ? s.leap : 0)
      theta = lerp(theta, w.swing.x, share)
      flex = lerp(flex, max(0.15, w.bend.x), share)
      abd = lerp(abd, w.open.x, share)
      inward = lerp(inward, lerp(0.22, 0.1, s.fall), air)
      const skidArm = o.side === s.skidSide ? -0.45 : 0.4
      theta = lerp(theta, skidArm, s.skid * 0.75)
      flex = lerp(flex, 0.75, s.skid * 0.7)
      theta += s.armLag.x + s.squash.x * 0.7 - o.side * s.twist.x * 0.45
      flex += max(0, -s.squash.x) * 1.6 + 0.25 * s.brake
      abd += max(0, s.spread.x) - s.squash.x * 0.4
      const shrug = 0.1 * air + s.squash.x * 0.25
      E(q, 0, 0, o.side * shrug)
      o.clavicle.quaternion.copy(q)
      // Shoulders take the chest's turn but only part of its lean
      E(qBase, tilt * 0.55, chestTurn, chestRoll * 0.8).multiply(q)
      const drop = o.side * (Math.PI / 2 - abd)
      E(q, -theta, -o.side * inward * 0.35, -drop)
      qArm.copy(qBase).multiply(q)
      const qClav = qChest.clone().multiply(o.clavicle.quaternion)
      E(q, -(theta + flex), -o.side * inward, -o.side * (Math.PI / 2 - abd * 0.55))
      const qFore = qBase.clone().multiply(q)
      const qHand = qFore.clone().multiply(E(q, 0, o.side * 0.08, -o.side * 0.06))
      // Captured arm swing, carried by the chest, with braking and landing drag on top
      const name = o.side === 1 ? 'Left' : 'Right'
      const drag = extra * 0.6 - s.armLag.x - s.squash.x * 0.7
      E(qa, drag, s.twist.x, s.bank.x * 0.8)
      const carry = (out: Quaternion, bone: string) =>
        out.slerp(qb.copy(qa).multiply(stride.q[boneIndex[name + bone]]), c)
      carry(qClav, 'Shoulder')
      carry(qArm, 'Arm')
      carry(qFore, 'ForeArm')
      carry(qHand, 'Hand')
      // The outside arm goes wide round the curve and the inside one stays tucked
      const inner = curl * o.side > 0,
        lean = abs(curl),
        shape = inner ? bend.inside : bend.outside
      const swing = (out: Quaternion, share: number, fold: number) =>
        out.premultiply(
          E(
            qa,
            -fold * lean,
            (curl * bend.chestTurn - o.side * shape.across * lean) * share,
            o.side * shape.open * lean * share - curl * bend.chestRoll,
          ),
        )
      swing(qClav, 0.15, 0)
      swing(qArm, 1, 0)
      swing(qFore, 0.8, shape.fold)
      swing(qHand, 0.8, shape.fold)
      const keep = s.keep.arms[o.side === 1 ? 0 : 1]
      ;[qClav, qArm, qFore, qHand].forEach((k, i) => keep[i].apply(k, dt))
      place(o.clavicle, qChest, qClav)
      place(o.arm, qClav, qArm)
      place(o.fore, qArm, qFore)
      place(o.hand, qFore, qHand)
      if (o.mesh?.morphTargetInfluences)
        o.mesh.morphTargetInfluences[0] = lerp(0.22, lerp(0.3, 0.62, run), c) * (1 - 0.7 * air)
    })
  }

  return {
    tick,
    reset,
    get state() {
      return s
    },
  }
}
export type Animator = ReturnType<typeof createAnimator>
