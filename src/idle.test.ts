import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Bone, Quaternion } from 'three'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { skeleton } from './skeleton.ts'
import { heightAt } from './terrain.ts'

// Standing still has to look still. A twitch that would vanish in a run is glaring here.
function twitch(
  place: { x: number; z: number; yaw: number },
  runFor: number,
  speed: number,
  settle: number,
) {
  const root = skeleton(),
    b = spawn()
  Object.assign(b, place, {
    y: heightAt(place.x, place.z),
    heading: place.yaw,
    goalYaw: place.yaw,
  })
  const a = createAnimator(root)
  a.reset(b)
  const joints: Bone[] = []
  root.traverse((o) => void (o instanceof Bone && joints.push(o)))
  const last = joints.map((j) => j.quaternion.clone()),
    turn = joints.map(() => 0),
    q = new Quaternion()
  const worst = { w: 0, jerk: 0, joint: '', t: 0 }
  const go = { x: Math.sin(place.yaw) * speed, z: Math.cos(place.yaw) * speed }
  for (let i = 0; i < (runFor + 9) * 120; i++) {
    const t = i / 120 - runFor
    advance(b, { ...idleInput, ...(t < 0 ? go : {}) }, defaults, 1 / 120)
    a.tick(b, 1 / 120)
    joints.forEach((j, k) => {
      const w = q.copy(j.quaternion).angleTo(last[k]) * 120,
        jerk = Math.abs(w - turn[k])
      last[k].copy(j.quaternion)
      turn[k] = w
      // From the first frame after a load, or once a stop has settled
      if (t < settle) return
      if (jerk > worst.jerk) Object.assign(worst, { w, jerk, joint: j.name, t })
    })
  }
  return worst
}
test('standing still is still: on load, after any stop, on flat ground and slopes', () => {
  const check = (name: string, m: ReturnType<typeof twitch>) =>
    assert.ok(
      m.jerk < 0.25,
      `${name}: ${m.joint} jumps by ${m.jerk.toFixed(2)} rad/s at ${m.t.toFixed(2)}`,
    )
  const home = spawn()
  check('load', twitch({ x: home.x, z: home.z, yaw: home.yaw }, 0, 0, 2 / 120))
  for (const yaw of [0, 1.57, 3.14, -1.57])
    check('slope ' + yaw, twitch({ x: 10, z: 0, yaw }, 0, 0, 1))
  for (let k = 0; k < 12; k++)
    for (const speed of [0.5, 1])
      check(
        `stop ${speed} ${k}`,
        twitch({ x: -10, z: 6.5, yaw: Math.PI / 2 }, 1.2 + k * 0.054, speed, 1.3),
      )
})
