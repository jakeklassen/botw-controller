import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput } from './controller.ts'
import { skeleton } from './skeleton.ts'
import { begin } from './takes.ts'

// Walk for a while, let go, and stand. Returns the trunk's lean in degrees and the hip height.
function walk(x: number, z: number, seconds: number, stick: number) {
  const b = begin({ seconds: 0, start: { x, z, yaw: 0 }, input: () => ({}) }),
    root = skeleton(),
    a = createAnimator(root)
  a.reset(b)
  let back = 90,
    lean = 0,
    hip = 0
  const go = Math.round(seconds * 120)
  for (let i = 0; i < go + 240; i++) {
    advance(b, { ...idleInput, z: i < go ? stick : 0 }, defaults, 1 / 120)
    a.tick(b, 1 / 120)
    root.position.set(b.x, b.y, b.z)
    root.rotation.y = b.yaw
    root.updateMatrixWorld(true)
    const at = (n: string) =>
      root.getObjectByName('QuickRigCharacter_' + n)!.getWorldPosition(new Vector3())
    const hips = at('Hips'),
      neck = at('Neck')
    lean = (Math.atan2(neck.z - hips.z, neck.y - hips.y) * 180) / Math.PI
    // Above the lower foot: astride an edge that leg is straight and the other knee bends
    hip = hips.y - Math.min(...a.state.feet.map((f) => f.at.y))
    if (i > 60 && i < go) back = Math.min(back, lean)
  }
  return { back, lean, hip }
}

test('on stairs he stays over his feet, walking down and standing on any tread', () => {
  const flat = walk(0, 6.5, 2, 0.5)
  for (let seconds = 1.5; seconds < 3.6; seconds += 0.1) {
    const r = walk(17, -0.8, seconds, 0.5)
    const at = `let go after ${seconds.toFixed(1)} s`
    assert.ok(r.back > flat.back - 1, `${at}: leans back to ${r.back.toFixed(1)} walking down`)
    assert.ok(Math.abs(r.lean - flat.lean) < 1, `${at}: stands leaning ${r.lean.toFixed(1)}`)
    assert.ok(r.hip > flat.hip - 0.03, `${at}: stands crouched, hips at ${r.hip.toFixed(2)} m`)
  }
})
