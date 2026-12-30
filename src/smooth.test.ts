import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { createAnimator } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { skeleton } from './skeleton.ts'
import { begin, inputAt, takes, type Take } from './takes.ts'
import { mounds, solids } from './terrain.ts'

// Sharpest change in a swinging foot's sideways speed while running circles, in m/s²
function sideways(size: number, sprint: number, rate: number) {
  const b = spawn(),
    a = createAnimator(skeleton())
  const east = Math.PI / 2
  Object.assign(b, { yaw: east, heading: east, goalYaw: east })
  a.reset(b)
  const seen: number[][] = [[], []]
  let worst = 0
  for (let i = 0; i < 720; i++) {
    const way = (i / 120) * rate
    const input = { ...idleInput, x: size * Math.cos(way), z: -size * Math.sin(way), sprint }
    advance(b, input, defaults, 1 / 120)
    a.tick(b, 1 / 120)
    a.state.feet.forEach((f, k) => {
      if (f.planted) {
        seen[k] = []
        return
      }
      seen[k].push((f.ankle.x - b.x) * Math.cos(b.yaw) - (f.ankle.z - b.z) * Math.sin(b.yaw))
      const [p, q, r] = seen[k].slice(-3)
      if (i > 240 && r !== undefined) worst = Math.max(worst, Math.abs(p - 2 * q + r) * 14400)
    })
  }
  return worst
}

test('running in a circle, a leg passes the other in one sweep without dodging it', () => {
  const [oldSolids, oldMounds] = [solids.splice(0), mounds.splice(0)]
  try {
    for (const [name, size, sprint] of [
      ['walk', 0.5, 0],
      ['jog', 0.75, 0],
      ['run', 1, 0],
      ['sprint', 1, 1],
    ] as const)
      for (const rate of [1, 2, 3.2, -3.2, 4.5]) {
        const jolt = sideways(size, sprint, rate)
        assert.ok(jolt < 65, `${name} turning at ${rate}: foot jolts sideways, ${jolt.toFixed(0)}`)
      }
  } finally {
    solids.push(...oldSolids)
    mounds.push(...oldMounds)
  }
})

test('down stairs a swinging foot never falls a whole step at once', () => {
  for (const name of ['stairsdown', 'stairsdownwalk', 'stairsstop']) {
    const take = takes[name],
      b = begin(take),
      a = createAnimator(skeleton())
    a.reset(b)
    const last = [NaN, NaN]
    for (let i = 0; i < take.seconds * 120; i++) {
      advance(b, inputAt(take, i / 120), defaults, 1 / 120)
      a.tick(b, 1 / 120)
      a.state.feet.forEach((f, k) => {
        const fall = last[k] - f.ankle.y
        if (!f.planted)
          assert.ok(!(fall > 0.09), `${name} at ${(i / 120).toFixed(2)}: ${fall.toFixed(3)} m`)
        last[k] = f.ankle.y
      })
    }
  }
})

// How sharply a joint changes speed from one tick to the next, over whole takes
function pops(take: Take, names: string[]) {
  const b = begin(take),
    root = skeleton(),
    anim = createAnimator(root)
  anim.reset(b)
  const joints = names.map((n) => ({
    o: root.getObjectByName('QuickRigCharacter_' + n)!,
    q: new Quaternion(),
    w: new Vector3(),
  }))
  let worst = { pop: 0, at: '' }
  for (let i = 0; i < take.seconds * 120; i++) {
    advance(b, inputAt(take, i / 120), defaults, 1 / 120)
    anim.tick(b, 1 / 120)
    root.updateMatrixWorld(true)
    joints.forEach((j, k) => {
      const q = j.o.getWorldQuaternion(new Quaternion())
      const d = q.clone().multiply(j.q.clone().invert())
      const s = Math.hypot(d.x, d.y, d.z)
      const w = new Vector3(d.x, d.y, d.z).multiplyScalar(
        s > 1e-9 ? ((d.w < 0 ? -240 : 240) * Math.atan2(s, Math.abs(d.w))) / s : 0,
      )
      const pop = w.distanceTo(j.w)
      if (i > 10 && pop > worst.pop) worst = { pop, at: `${names[k]} at ${(i / 120).toFixed(2)}` }
      j.q = q
      j.w = w
    })
  }
  return worst
}

test('trunk and arms carry their momentum through every change of move', () => {
  const upper = ['Hips', 'Spine2', 'Head', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm']
  for (const [name, take] of Object.entries(takes)) {
    const { pop, at } = pops(take, upper)
    assert.ok(pop < 10, `${name}, ${at}: ${pop.toFixed(1)} rad/s in one tick`)
  }
})

test('a jump pushes off instead of yanking the legs from the ground', () => {
  for (const name of ['jump', 'sprintjump', 'hop']) {
    const { pop, at } = pops(takes[name], ['LeftLeg', 'RightLeg', 'LeftUpLeg', 'RightUpLeg'])
    assert.ok(pop < 28, `${name}, ${at}: ${pop.toFixed(1)} rad/s in one tick`)
  }
})
