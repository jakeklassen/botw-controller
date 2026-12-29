import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { skeleton } from './skeleton.ts'
import { heightAt, mounds, solids } from './terrain.ts'

// Settle into a stride on one long ramp and watch the left leg
function ramp(grade: number, stick: number, sprint: number) {
  solids.push({ x: 0, z: 0, w: 20, d: 50, h: -grade * 50, h2: 0, axis: 'z' })
  const root = skeleton(),
    a = createAnimator(root),
    b = spawn()
  Object.assign(b, { z: -20, y: heightAt(0, -20), yaw: 0, heading: 0, goalYaw: 0 })
  a.reset(b)
  const at = (n: string) =>
    root.getObjectByName('QuickRigCharacter_' + n)!.getWorldPosition(new Vector3())
  let high = 0,
    drop = 0,
    clear = 1,
    knee = 0,
    planted = true,
    last = 0
  for (let i = 0; i < 480; i++) {
    advance(b, { ...idleInput, z: stick, sprint }, defaults, 1 / 120)
    a.tick(b, 1 / 120)
    root.position.set(b.x, b.y, b.z)
    root.rotation.y = b.yaw
    root.updateMatrixWorld(true)
    const foot = at('LeftFoot'),
      toe = at('LeftToeBase'),
      shin = at('LeftLeg')
    const y = foot.y - b.y,
      f = a.state.feet[0]
    if (i > 180) {
      if (!f.planted) {
        high = Math.max(high, y)
        drop = Math.max(drop, last - y)
        clear = Math.min(clear, toe.y - heightAt(toe.x, toe.z))
      } else if (!planted) {
        const bend = shin.clone().sub(at('LeftUpLeg')).angleTo(foot.clone().sub(shin))
        knee = Math.max(knee, 180 - (bend * 180) / Math.PI)
      }
    }
    planted = f.planted
    last = y
  }
  solids.pop()
  return { high, drop, clear, knee }
}
test('downhill the foot skims the slope and lands on a bent knee', () => {
  const [oldSolids, oldMounds] = [solids.splice(0), mounds.splice(0)]
  try {
    for (const [name, stick, sprint] of [
      ['walk', 0.5, 0],
      ['jog', 0.75, 0],
      ['run', 1, 0],
      ['sprint', 1, 1],
    ] as const) {
      const flat = ramp(0, stick, sprint)
      for (const grade of [-0.3, -0.57]) {
        const r = ramp(grade, stick, sprint)
        const at = `${name} at ${grade}`
        assert.ok(r.high < flat.high + 0.14, `${at}: foot flung ${r.high.toFixed(2)} m up`)
        assert.ok(r.drop < 0.055, `${at}: foot drops ${r.drop.toFixed(3)} m in a tick`)
        assert.ok(r.clear > 0, `${at}: toes ${r.clear.toFixed(3)} m from the ground`)
        assert.ok(
          r.knee < flat.knee + (name === 'walk' ? 12 : 3),
          `${at}: lands on a ${r.knee.toFixed(0)} degree knee`,
        )
      }
    }
  } finally {
    solids.push(...oldSolids)
    mounds.push(...oldMounds)
  }
})
