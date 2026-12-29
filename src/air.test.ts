import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { createAnimator } from './animator.ts'
import { advance, defaults } from './controller.ts'
import { skeleton } from './skeleton.ts'
import { begin, inputAt, takes } from './takes.ts'

// Direction of each upper arm in the body's axes, for every tick in the air
function flight(name: string) {
  const root = skeleton(),
    a = createAnimator(root),
    b = begin(takes[name])
  a.reset(b)
  const at = (n: string) =>
    root.worldToLocal(
      root.getObjectByName('QuickRigCharacter_' + n)!.getWorldPosition(new Vector3()),
    )
  const ticks: { out: number[]; swing: number[] }[] = []
  for (let i = 0; i < takes[name].seconds * 120; i++) {
    advance(b, inputAt(takes[name], i / 120), defaults, 1 / 120)
    a.tick(b, 1 / 120)
    root.updateMatrixWorld(true)
    if (b.grounded) continue
    const arms = ['Left', 'Right'].map((s) =>
      at(s + 'ForeArm')
        .sub(at(s + 'Arm'))
        .normalize(),
    )
    ticks.push({
      out: arms.map((d, k) => Math.asin(d.x * (k ? -1 : 1))),
      swing: arms.map((d) => Math.atan2(d.z, -d.y)),
    })
  }
  return ticks
}
test('a jump is a leap: arms stay in, oppose each other and never freeze', () => {
  for (const name of ['jump', 'sprintjump', 'hop']) {
    const f = flight(name)
    assert.ok(f.length > 40, name)
    const wide = Math.max(...f.flatMap((t) => t.out))
    assert.ok(wide < 0.75, `${name}: an arm spreads ${wide.toFixed(2)} rad`)
    const apart = Math.max(...f.map((t) => Math.abs(t.swing[0] - t.swing[1])))
    assert.ok(apart > (name === 'hop' ? 0.2 : 1), `${name}: arms ${apart.toFixed(2)} rad apart`)
    // Over any 0.15 s after the first moment, at least one arm is visibly moving
    for (let i = 12; i + 18 < f.length; i++) {
      const moved = Math.max(...[0, 1].map((k) => Math.abs(f[i + 18].swing[k] - f[i].swing[k])))
      assert.ok(moved > 0.03, `${name}: arms frozen ${(i / 120).toFixed(2)} s into the jump`)
    }
  }
})
