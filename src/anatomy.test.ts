import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion } from 'three'
import { anatomy } from './anatomy.ts'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { boneIndex } from './gaits.ts'
import { skeleton } from './skeleton.ts'
import type { Input } from './controller.ts'

const dir = (deg: number) => ({
  x: Math.cos((deg * Math.PI) / 180),
  z: -Math.sin((deg * Math.PI) / 180),
})
function play(seconds: number, input: (t: number) => Partial<Input>, tune = defaults) {
  const root = skeleton(),
    b = spawn()
  Object.assign(b, { x: -14, z: 6.5, yaw: Math.PI / 2, heading: Math.PI / 2, goalYaw: Math.PI / 2 })
  const a = createAnimator(root),
    look = anatomy(root)
  a.reset(b)
  return {
    root,
    a,
    b,
    run(each: (m: ReturnType<typeof look>, t: number) => void) {
      for (let i = 0; i < seconds * 120; i++) {
        advance(b, { ...idleInput, ...input(i / 120) }, tune, 1 / 120)
        a.tick(b, 1 / 120)
        root.position.set(b.x, b.y, b.z)
        root.rotation.y = b.yaw
        if (i > 60) each(look(), i / 120)
      }
    },
  }
}

// Every way of changing direction, started on every part of the stride. An earlier version
// passed all of its contact tests while its legs crossed in many reversals.
test('legs never pass through each other or cross at the knee, however a turn starts', () => {
  for (const sprint of [0, 1])
    for (const turn of [60, 90, 115, 130, 145, 155, 180])
      for (const side of [1, -1])
        for (let k = 0; k < 12; k++) {
          const at = 1.3 + k * 0.054
          play(at + 0.9, (t) => ({ ...dir(t < at ? 0 : side * turn), sprint })).run((m, t) => {
            const where = `${sprint ? 'sprint' : 'run'} ${side * turn} at ${at.toFixed(2)}, t ${t.toFixed(2)}`
            assert.ok(m.gap > 0.055, `legs ${m.gap.toFixed(3)} m apart: ${where}`)
            assert.ok(m.knees > -0.02, `knees crossed by ${m.knees.toFixed(3)}: ${where}`)
            assert.ok(m.twist < 1.05, `shoe twisted ${m.twist.toFixed(2)} from the knee: ${where}`)
          })
        }
})

test('steady strides stay close to the styled ones they aim for', () => {
  const names = ['LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg']
  for (const [name, input] of [
    ['walk', { x: 0.5 }],
    ['run', { x: 1 }],
    ['sprint', { x: 1, sprint: 1 }],
  ] as const) {
    const g = play(3, () => input)
    const joints = names.map((n) => g.root.getObjectByName('QuickRigCharacter_' + n)!)
    const hips = g.root.getObjectByName('QuickRigCharacter_Hips')!
    const q = new Quaternion(),
      inv = new Quaternion()
    let sum = 0,
      n = 0,
      last = NaN,
      bob = 0,
      meant = 0,
      was = NaN
    g.run((_, t) => {
      if (t < 1.5) return
      g.root.getWorldQuaternion(inv).invert()
      joints.forEach((o, k) => {
        const e = o
          .getWorldQuaternion(q)
          .premultiply(inv)
          .angleTo(g.a.state.stride.q[boneIndex[names[k]]])
        sum += e * e
        n++
      })
      if (last === last) bob = Math.max(bob, Math.abs(hips.position.y - last) * 120)
      last = hips.position.y
      const y = g.a.state.stride.hip.y
      if (was === was) meant = Math.max(meant, Math.abs(y - was) * 120)
      was = y
    })
    const rms = (Math.sqrt(sum / n) * 180) / Math.PI
    assert.ok(rms < 9, `${name} legs are ${rms.toFixed(1)} degrees from the styled stride`)
    assert.ok(
      bob < meant + 0.1,
      `${name} pelvis moves at ${bob.toFixed(2)} m/s, the stride asks for ${meant.toFixed(2)}`,
    )
  }
})
