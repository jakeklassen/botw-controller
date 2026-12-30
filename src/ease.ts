import { Quaternion, Vector3 } from 'three'

// Keeps the body's momentum when what it is told to do changes. Every pose here comes from
// rules that can switch between one tick and the next. When the goal's speed jumps by more than
// muscle could manage, the excess goes into an offset that fades out, so the body carries on
// from the motion it had. This is the idea behind "inertialization" (Bollo, GDC 2018), except
// that it notices the switch by itself and nobody has to announce one.
const cap = (v: Vector3, most: number) => {
  const size = v.length()
  // What is left over the limit
  return size > most ? v.multiplyScalar(1 - most / size) : v.set(0, 0, 0)
}
class Carry {
  readonly off = new Vector3()
  readonly vel = new Vector3()
  protected readonly speed = new Vector3()
  protected ticks = 0
  private readonly d = new Vector3()
  // limit: how fast the goal may change speed, per second. rate: how fast an offset fades.
  protected readonly limit: number
  protected readonly rate: number
  constructor(limit: number, rate: number) {
    this.limit = limit
    this.rate = rate
  }
  protected follow(speed: Vector3, dt: number) {
    // The first two ticks only find out how fast the goal moves
    if (this.ticks++ > 1) this.vel.sub(cap(this.d.subVectors(speed, this.speed), this.limit * dt))
    this.speed.copy(speed)
    // Critically damped back to nothing, exact for any tick length
    const k = Math.exp(-this.rate * dt)
    this.d.copy(this.vel).addScaledVector(this.off, this.rate)
    this.off.addScaledVector(this.d, dt).multiplyScalar(k)
    this.vel.addScaledVector(this.d, -this.rate * dt).multiplyScalar(k)
  }
}
export class CarryPoint extends Carry {
  private readonly last = new Vector3()
  private readonly v = new Vector3()
  apply(goal: Vector3, dt: number) {
    this.v.subVectors(goal, this.last).divideScalar(dt)
    this.last.copy(goal)
    this.follow(this.v, dt)
    return goal.add(this.off)
  }
}
export class CarryTurn extends Carry {
  private readonly last = new Quaternion()
  private readonly v = new Vector3()
  private readonly q = new Quaternion()
  apply(goal: Quaternion, dt: number) {
    const q = this.q.copy(this.last).invert().premultiply(goal)
    const sign = q.w < 0 ? -1 : 1,
      s = Math.hypot(q.x, q.y, q.z)
    this.v.set(q.x, q.y, q.z)
    this.v.multiplyScalar(s > 1e-9 ? (sign * 2 * Math.atan2(s, Math.abs(q.w))) / s / dt : 0)
    this.last.copy(goal)
    this.follow(this.v, dt)
    const a = this.off.length()
    if (a < 1e-6) return goal
    const k = Math.sin(a / 2) / a
    return goal.premultiply(q.set(this.off.x * k, this.off.y * k, this.off.z * k, Math.cos(a / 2)))
  }
}
