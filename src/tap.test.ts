import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { skeleton } from './skeleton.ts'

// Hammer one direction key at every rhythm from a flutter to separate presses
test('tapping a direction walks: legs take turns, pass each other and never hang', () => {
  for (let on = 5; on <= 24; on++)
    for (let off = 8; off <= 40; off += 2) {
      const b = spawn(),
        a = createAnimator(skeleton())
      const at = `${on} ticks on, ${off} off`
      a.reset(b)
      const up = [0, 0],
        down = [true, true]
      // A leg may gather beside the other and then lead off. One already in front may not go again.
      let last = -1,
        led = false,
        repeats = 0,
        steps = 0
      for (let i = 0; i < 480; i++) {
        advance(b, { ...idleInput, z: i > 30 && i % (on + off) < on ? -1 : 0 }, defaults, 1 / 120)
        a.tick(b, 1 / 120)
        a.state.feet.forEach((f, k) => {
          up[k] = f.planted ? 0 : up[k] + 1
          assert.ok(up[k] < 78, `${at}: a foot hangs in the air for over 0.65 s`)
          if (f.planted && !down[k]) {
            steps++
            const other = a.state.feet[1 - k]
            const ahead =
              (f.at.x - other.at.x) * Math.sin(b.yaw) + (f.at.z - other.at.z) * Math.cos(b.yaw)
            if (last === k && led) repeats++
            last = k
            led = ahead > 0.02
          }
          down[k] = f.planted
        })
      }
      assert.ok(steps >= 8, `${at}: only ${steps} steps`)
      assert.ok(repeats <= steps * 0.1, `${at}: the same leg goes twice ${repeats} of ${steps}`)
    }
})
