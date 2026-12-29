import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { skeleton } from './skeleton.ts'

// Turn hard at every point of the stride and watch the free leg, in the body's own axes
function pivot(stick: number, degrees: number, standing: boolean) {
  const worst = { wide: 0, step: 0 }
  for (let k = 0; k < (standing ? 1 : 13); k++) {
    const b = spawn(),
      a = createAnimator(skeleton())
    const east = Math.PI / 2
    Object.assign(b, { x: -8, z: 6.5, yaw: east, heading: east, goalYaw: east })
    a.reset(b)
    const at = standing ? 0.3 : 1.3 + k * 0.054
    const last = [0, 0]
    for (let i = 0; i < (at + 0.7) * 120; i++) {
      const on = i / 120 >= at
      const way = on ? (degrees * Math.PI) / 180 : 0
      const size = standing && !on ? 0 : stick
      const input = { ...idleInput, x: size * Math.cos(way), z: -size * Math.sin(way) }
      advance(b, input, defaults, 1 / 120)
      a.tick(b, 1 / 120)
      a.state.feet.forEach((f, j) => {
        const x =
          f.side * ((f.ankle.x - b.x) * Math.cos(b.yaw) - (f.ankle.z - b.z) * Math.sin(b.yaw))
        if (on && !f.planted) {
          worst.wide = Math.max(worst.wide, x)
          worst.step = Math.max(worst.step, Math.abs(x - last[j]))
        }
        last[j] = x
      })
    }
  }
  return worst
}
test('the free leg passes under the body in a turn instead of swinging out', () => {
  for (const [name, stick, standing, limit] of [
    ['from rest', 1, true, 0.2],
    ['walking', 0.5, false, 0.27],
    ['running', 1, false, 0.36],
  ] as const)
    for (const degrees of [90, 135, 180]) {
      const w = pivot(stick, degrees, standing)
      const at = `${name}, ${degrees} degrees`
      assert.ok(w.wide < limit, `${at}: foot ${w.wide.toFixed(2)} m out to the side`)
      assert.ok(w.step < 0.07, `${at}: foot jumps ${w.step.toFixed(3)} m sideways in a tick`)
    }
})
