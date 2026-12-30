import { heightAt, stepUp } from './terrain.ts'

// The controller decides where the body goes. It knows nothing about bones.
export type Input = {
  // Camera-relative stick in world axes, length 0..1
  x: number
  z: number
  sprint: number
  walk: boolean
  jump: boolean
  jumpHeld: boolean
}
export const idleInput: Input = { x: 0, z: 0, sprint: 0, walk: false, jump: false, jumpHeld: false }

export const defaults = {
  walk: 1.15,
  run: 4.4,
  sprint: 5.6,
  acceleration: 24,
  braking: 25,
  skid: 24,
  turning: 1,
  jump: 1.3,
}
export type Tuning = typeof defaults

export const spawn = () => ({
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  speed: 0,
  // Direction of travel and direction the chest faces. They part company in a skid.
  heading: Math.PI,
  yaw: Math.PI,
  yawRate: 0,
  goalYaw: Math.PI,
  wants: false,
  grounded: true,
  launched: false,
  skid: false,
  // Reversal: way round (+1 is to the left), facing on the way out, speed going in
  spin: 0,
  exit: 0,
  entry: 0,
  // Which foot lands next, +1 left. The animator keeps this up to date.
  nextFoot: 1,
  // The braking foot is down, so the body may turn round it
  braced: false,
  push: 0,
  recover: 0,
  buffer: 0,
  grace: 0,
  air: 0,
  // Set for exactly one tick
  landed: 0,
  jumped: false,
  // Height change from a step rather than a slope, also for one tick
  hop: 0,
  grade: 0,
  decel: 0,
})
export type Body = ReturnType<typeof spawn>

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (v: number, a: number, b: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const approach = (v: number, to: number, by: number) =>
  v < to ? Math.min(to, v + by) : Math.max(to, v - by)

export function targetSpeed(size: number, input: Pick<Input, 'walk' | 'sprint'>, t: Tuning) {
  if (size < 0.01) return 0
  if (input.walk) return t.walk * Math.min(1, size * 1.4)
  const m = Math.min(1, size)
  if (m < 0.5) return lerp(0.5, t.walk, m / 0.5)
  return lerp(
    lerp(t.walk, t.run, smooth(m, 0.5, 0.97)),
    t.sprint,
    input.sprint * smooth(m, 0.5, 0.9),
  )
}

export const gravity = (vy: number, held: boolean, launched: boolean) => {
  if (launched && !held && vy > 2.4) return 54
  // Light at the top, heavy on the way down
  if (Math.abs(vy) < 1.5) return 18
  return vy > 0 ? 24 : 31
}

const radius = 0.2
function blocked(x: number, z: number, limit: number) {
  for (const [dx, dz] of [
    [0, 0],
    [radius, 0],
    [-radius, 0],
    [0, radius],
    [0, -radius],
  ])
    if (heightAt(x + dx, z + dz) > limit) return true
  return false
}

export function advance(b: Body, input: Input, t: Tuning, dt: number) {
  b.landed = b.hop = 0
  b.jumped = false
  const size = Math.hypot(input.x, input.z)
  let want = targetSpeed(size, input, t)
  b.wants = want > 0
  // Between two keys a reversal still knows where it was going
  const aim = b.wants ? Math.atan2(input.x, input.z) : b.skid ? b.exit : b.heading
  const before = b.speed
  if (input.jump) b.buffer = 0.13

  if (b.grounded) {
    const sx = Math.sin(b.heading),
      sz = Math.cos(b.heading)
    const rise =
      heightAt(b.x + sx * 0.25, b.z + sz * 0.25) - heightAt(b.x - sx * 0.25, b.z - sz * 0.25)
    const grade = Math.abs(rise) > 0.5 ? 0 : clamp(rise / 0.5, -1, 1)
    b.grade += (grade - b.grade) * (1 - Math.exp(-dt * 14))
    want *= 1 - 0.34 * clamp(b.grade, 0, 1)
    const off = wrap(aim - b.heading)

    if (b.skid) {
      // Commit to the plant, but let go at once if the player changes their mind.
      // Letting go only finishes the plant without the push.
      if (Math.abs(off) < 1.1) b.skid = false
      else {
        b.speed = Math.max(0, b.speed - t.skid * dt)
        if (b.speed < 0.25) {
          b.skid = false
          b.push = b.wants ? 0.24 : 0
          b.heading = aim
          b.speed = b.wants ? 0.25 : 0
        }
      }
    } else if (b.wants && b.speed > 3 && Math.abs(off) > 2.5) {
      b.skid = true
      b.entry = b.speed
      // Turning away from the braking foot keeps the legs apart. Turning into it crosses
      // them. A reversal can go either way round, so the foot that lands next decides.
      b.spin = -b.nextFoot
      b.exit = aim
    } else if (!b.wants) {
      b.speed = Math.max(0, b.speed - t.braking * lerp(0.42, 1, smooth(b.speed, 0.4, 2.6)) * dt)
    } else {
      // Nobody corners at 5 g. The faster the run, the wider the turn.
      const rate =
        t.turning * Math.min(lerp(40, 12, clamp(b.speed / 1.5, 0, 1)), 15 / Math.max(b.speed, 0.4))
      b.heading = wrap(b.heading + clamp(off, -rate * dt, rate * dt))
      // A tight turn costs some pace. It comes back on the way out.
      const top = want * (1 - 0.5 * smooth(Math.abs(off), 0.3, 1.5))
      let gain = b.speed < t.run ? t.acceleration : 9
      if (b.push > 0) gain *= 1.4
      if (b.recover > 0) gain *= 0.3
      b.speed = approach(b.speed, top, (top > b.speed ? gain : 20) * dt)
    }
    // Turning back during the push off is a new turn, free to go the short way round
    b.push = b.wants && Math.abs(wrap(aim - b.exit)) > 1 ? 0 : Math.max(0, b.push - dt)
    b.recover = Math.max(0, b.recover - dt)
    b.vx = Math.sin(b.heading) * b.speed
    b.vz = Math.cos(b.heading) * b.speed
    b.grace = 0.1
  } else {
    b.skid = false
    b.grade *= Math.exp(-dt * 6)
    const top = Math.min(want, Math.max(3.4, Math.hypot(b.vx, b.vz)))
    const dx = (b.wants ? Math.sin(aim) * top : b.vx * 0.9) - b.vx,
      dz = (b.wants ? Math.cos(aim) * top : b.vz * 0.9) - b.vz
    const d = Math.hypot(dx, dz)
    const m = d ? Math.min(1, ((b.wants ? 12 : 3) * dt) / d) : 0
    b.vx += dx * m
    b.vz += dz * m
    b.speed = Math.hypot(b.vx, b.vz)
    if (b.speed > 0.4) b.heading = Math.atan2(b.vx, b.vz)
    b.grace = Math.max(0, b.grace - dt)
  }

  // Chest facing: a spring, so turns wind up and settle. The skid holds the old
  // facing for a beat, then whips round while the feet are still planted.
  if (b.skid) {
    b.exit = aim
    let total = wrap(aim - b.heading)
    if (total * b.spin < 0) total += b.spin * 2 * Math.PI
    // Side-on into the plant, then through to the way out as the weight comes back
    b.goalYaw = wrap(b.heading + total * (b.speed < b.entry * 0.45 ? 1 : b.braced ? 0.6 : 0.24))
  } else if (b.wants) {
    // The chest leads into a turn, less so at speed, where it would twist the stride sideways
    const lead = lerp(0.5, 0.18, smooth(b.speed, 0.8, 3))
    b.goalYaw = b.grounded ? wrap(b.heading + clamp(wrap(aim - b.heading), -lead, lead)) : aim
  }
  const stiff = b.skid || b.push > 0 ? 25 : b.grounded ? 21 : 9
  let e = wrap(b.goalYaw - b.yaw)
  if ((b.skid || b.push > 0) && Math.abs(e) > 1 && e * b.spin < 0) e += b.spin * 2 * Math.PI
  else if (Math.abs(e) > 2 && Math.abs(b.yawRate) > 2 && e * b.yawRate < 0)
    e += Math.sign(b.yawRate) * 2 * Math.PI
  b.yawRate += (stiff * stiff * e - 2 * 0.92 * stiff * b.yawRate) * dt
  b.yaw = wrap(b.yaw + b.yawRate * dt)

  if (b.buffer > 0 && b.grace > 0) {
    b.vy = Math.sqrt(2 * 24 * (t.jump - 0.0625) + 2.25)
    b.grounded = false
    b.launched = b.jumped = true
    b.buffer = b.grace = b.air = 0
  }
  b.buffer = Math.max(0, b.buffer - dt)

  const limit = b.y + (b.grounded ? stepUp : 0.2)
  const nx = b.x + b.vx * dt,
    nz = b.z + b.vz * dt
  // If already inside the clearance ring (dropping off a ledge), use the centre alone.
  const inside = blocked(b.x, b.z, limit)
  const hit = (x: number, z: number) => (inside ? heightAt(x, z) > limit : blocked(x, z, limit))
  if (!hit(nx, b.z)) b.x = nx
  else b.vx = 0
  if (!hit(b.x, nz)) b.z = nz
  else b.vz = 0
  if (b.vx === 0 || b.vz === 0) b.speed = Math.min(b.speed, Math.hypot(b.vx, b.vz) + 0.02)

  const floor = heightAt(b.x, b.z)
  if (b.grounded) {
    const rise = floor - b.y
    if (rise < -stepUp) {
      b.grounded = b.launched = false
      b.vy = Math.min(0, b.grade * b.speed)
      b.air = 0
    } else {
      if (Math.abs(rise) > b.speed * dt * 1.2 + 0.004) b.hop = rise
      b.y = floor
      b.vy = 0
    }
  }
  if (!b.grounded) {
    const g = gravity(b.vy, input.jumpHeld, b.launched)
    b.y += b.vy * dt - 0.5 * g * dt * dt
    b.vy = Math.max(-26, b.vy - g * dt)
    b.air += dt
    if (b.y <= floor && b.vy <= 0) {
      b.hop = floor - b.y
      b.y = floor
      b.landed = Math.max(0.5, -b.vy)
      b.vy = 0
      b.grounded = true
      b.launched = false
      const heavy = smooth(b.landed, 11, 17)
      b.speed *= 1 - 0.08 * smooth(b.landed, 4, 9) - 0.6 * heavy
      b.recover = 0.3 * heavy
    }
  }
  b.decel = Math.max(0, (before - b.speed) / dt)
}
