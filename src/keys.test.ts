import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anatomy } from './anatomy.ts'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn, wrap } from './controller.ts'
import { skeleton } from './skeleton.ts'

// Nobody swaps two keys in the same instant. There is a moment with neither, and in slow motion
// people change their mind halfway through a turn.
function play(size: number, sprint: number, at: number, x: (t: number) => number) {
  const root = skeleton(),
    a = createAnimator(root),
    look = anatomy(root),
    b = spawn()
  const east = Math.PI / 2
  Object.assign(b, { x: -6, z: 6.5, yaw: east, heading: east, goalYaw: east })
  a.reset(b)
  const worst = { gap: 9, ankles: 9, turned: 0 }
  for (let i = 0; i < (at + 1.2) * 120; i++) {
    const t = i / 120 - at
    const was = b.yaw
    advance(b, { ...idleInput, x: size * (t < 0 ? 1 : x(t)), sprint }, defaults, 1 / 120)
    a.tick(b, 1 / 120)
    root.position.set(b.x, b.y, b.z)
    root.rotation.y = b.yaw
    if (t < 0) continue
    const m = look()
    worst.gap = Math.min(worst.gap, m.gap)
    worst.ankles = Math.min(worst.ankles, m.ankles)
    worst.turned += Math.abs(wrap(b.yaw - was))
  }
  return worst
}
const paces = [
  ['walk', 0.5, 0],
  ['run', 1, 0],
  ['sprint', 1, 1],
] as const

test('a reversal between two keys never turns him through his own legs', () => {
  for (const [name, size, sprint] of paces)
    for (const gap of [0.02, 0.04, 0.07, 0.1, 0.15])
      for (let k = 0; k < 14; k++) {
        const at = 1.2 + k * 0.045
        const w = play(size, sprint, at, (t) => (t < gap ? 0 : -1))
        const where = `${name}, ${gap} s between keys, at ${at.toFixed(2)}`
        assert.ok(w.gap > 0.055, `legs ${w.gap.toFixed(3)} m apart: ${where}`)
        assert.ok(w.ankles > -0.06, `ankles crossed by ${(-w.ankles).toFixed(2)} m: ${where}`)
      }
})

test('changing his mind mid-turn neither tangles him nor spins him the long way', () => {
  for (const [name, size, sprint] of paces)
    for (const hold of [0.1, 0.15, 0.2, 0.25, 0.3])
      for (const gap of [0, 0.04])
        for (let k = 0; k < 10; k++) {
          const at = 1.2 + k * 0.06
          const w = play(size, sprint, at, (t) =>
            t < gap ? 0 : t < gap + hold ? -1 : t < 2 * gap + hold ? 0 : 1,
          )
          const where = `${name}, back after ${hold} s with ${gap} s between, at ${at.toFixed(2)}`
          assert.ok(w.gap > 0.035, `legs ${w.gap.toFixed(3)} m apart: ${where}`)
          assert.ok(w.ankles > -0.15, `ankles crossed by ${(-w.ankles).toFixed(2)} m: ${where}`)
          const degrees = (w.turned * 180) / Math.PI
          assert.ok(degrees < 400, `turned ${degrees.toFixed(0)} degrees in all: ${where}`)
        }
})
