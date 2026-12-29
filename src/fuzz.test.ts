import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, type Object3D } from 'three'
import { skeleton } from './skeleton.ts'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { arena } from './terrain.ts'

// A restless player: random stick, sprint and jumps all over the course
test('ten minutes of random input never breaks the pose or leaves the course', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const root = skeleton(),
    a = createAnimator(root),
    b = spawn()
  a.reset(b)
  const joints: Object3D[] = []
  root.traverse((o) => void joints.push(o))
  const last = joints.map(() => new Quaternion())
  let input = { ...idleInput },
    until = 0,
    snaps = 0
  const worst = { w: 0, joint: '', t: 0, mode: '' }
  const ticks = 600 * 120
  for (let i = 0; i < ticks; i++) {
    const t = i / 120
    if (t > until) {
      until = t + 0.05 + rnd() * 1.4
      const r = rnd() < 0.25 ? 0 : 0.3 + rnd() * 0.7,
        w = rnd() * 7
      input = {
        x: r * Math.cos(w),
        z: r * Math.sin(w),
        sprint: rnd() < 0.3 ? 1 : 0,
        walk: rnd() < 0.1,
        jump: false,
        jumpHeld: rnd() < 0.6,
      }
    }
    advance(b, { ...input, jump: rnd() < 0.006 }, defaults, 1 / 120)
    a.tick(b, 1 / 120)
    joints.forEach((j, k) => {
      assert.ok(Number.isFinite(j.quaternion.x + j.position.y), `NaN in ${j.name} at ${t}`)
      const w = j.quaternion.angleTo(last[k]) * 120
      last[k].copy(j.quaternion)
      if (i > 2 && w > 120) snaps++
      if (i > 2 && w > worst.w) Object.assign(worst, { w, joint: j.name, t, mode: a.state.mode })
    })
    assert.ok(
      Math.abs(b.x) < arena && Math.abs(b.z) < arena && b.y > -0.01 && b.y < 9,
      `left the course at ${t}`,
    )
  }
  console.log('snaps', snaps, 'of', ticks, JSON.stringify(worst))
  assert.ok(snaps < ticks * 0.001, `${snaps} snapped joints, worst ${JSON.stringify(worst)}`)
})
