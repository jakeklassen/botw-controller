import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, type Object3D } from 'three'
import { anatomy } from './anatomy.ts'
import { createAnimator, gait } from './animator.ts'
import { advance, defaults, idleInput, spawn } from './controller.ts'
import { anchors, blank, boneIndex, sampleGait } from './gaits.ts'
import { skeleton } from './skeleton.ts'

// The run was once a 3 m/s jog stretched to 5.2 m/s, holding its pose in the air and
// rushing through each contact. Every other test passed. These would not have.
test('each gait is used close to the speed it was recorded at', () => {
  for (const a of anchors) {
    const g = gait(a.speed)
    const cadence = g.rate * a.period
    assert.ok(cadence > 0.85 && cadence < 1.16, `${a.speed} m/s plays at ${cadence.toFixed(2)}x`)
    assert.ok(
      g.stretch > 0.88 && g.stretch < 1.2,
      `${a.speed} m/s strides are ${g.stretch.toFixed(2)}x`,
    )
  }
})

// A leg that floats and then blurs changes speed far more than the stride asks for
test('legs keep the timing of the styled stride all the way round', () => {
  const names = ['LeftUpLeg', 'LeftLeg']
  for (const input of [{ x: 0.5 }, { x: 1 }, { x: 1, sprint: 1 }]) {
    const root = skeleton(),
      a = createAnimator(root),
      b = spawn()
    Object.assign(b, { x: -14, z: 6.5, yaw: Math.PI / 2, heading: Math.PI / 2 })
    b.goalYaw = b.yaw
    a.reset(b)
    const bones = names.map((n) => root.getObjectByName('QuickRigCharacter_' + n)!)
    const now = bones.map(() => new Quaternion()),
      was = bones.map(() => new Quaternion()),
      inv = new Quaternion()
    const moved = Array.from({ length: 10 }, () => 0),
      count = moved.map(() => 0)
    for (let i = 0; i < 420; i++) {
      advance(b, { ...idleInput, ...input }, defaults, 1 / 120)
      a.tick(b, 1 / 120)
      root.position.set(b.x, b.y, b.z)
      root.rotation.y = b.yaw
      root.updateMatrixWorld(true)
      root.getWorldQuaternion(inv).invert()
      const k = Math.floor(a.state.phase * 10)
      bones.forEach((o, j) => {
        o.getWorldQuaternion(now[j]).premultiply(inv)
        if (i > 180) {
          moved[k] += now[j].angleTo(was[j])
          count[k]++
        }
        was[j].copy(now[j])
      })
    }
    // The same tenths of the styled stride
    const from = blank(),
      to = blank()
    const step = gait(b.speed).rate / 120
    moved.forEach((m, k) => {
      let real = 0
      for (let i = 0; i < 20; i++) {
        const p = (k + i / 20) / 10
        sampleGait(b.speed, p, from)
        sampleGait(b.speed, p + step, to)
        for (const n of names) real += from.q[boneIndex[n]].angleTo(to.q[boneIndex[n]]) / 40
      }
      const off = Math.abs(m / count[k] - real) * 120
      assert.ok(
        off < 4,
        `${b.speed.toFixed(1)} m/s, tenth ${k}: legs turn ${off.toFixed(1)} rad/s off the styled stride`,
      )
    })
  }
})

test('holding a circle never breaks the feet, the legs or the laws of physics', () => {
  for (const sprint of [0, 1])
    for (const spin of [1.5, 2.5, 3.5, 5, 7, 10])
      for (const side of [1, -1]) {
        const root = skeleton(),
          a = createAnimator(root),
          b = spawn(),
          look = anatomy(root)
        Object.assign(b, { x: -8, z: 6.5 })
        a.reset(b)
        const joints: Object3D[] = []
        root.traverse((o) => void joints.push(o))
        const last = joints.map(() => new Quaternion())
        let vx = 0,
          vz = 0
        for (let i = 0; i < 600; i++) {
          const w = (i / 120) * spin * side
          // Stay on the flat: only the steering is under test
          b.x = -8
          b.z = 6.5
          const x0 = b.x,
            z0 = b.z
          advance(b, { ...idleInput, x: Math.cos(w), z: Math.sin(w), sprint }, defaults, 1 / 120)
          for (const f of a.state.feet) {
            f.at.x -= b.x - x0
            f.at.z -= b.z - z0
            f.ankle.x -= b.x - x0
            f.ankle.z -= b.z - z0
          }
          b.x = x0
          b.z = z0
          a.tick(b, 1 / 120)
          root.position.set(b.x, b.y, b.z)
          root.rotation.y = b.yaw
          const where = `${sprint ? 'sprint' : 'run'} at ${spin * side} rad/s, t ${(i / 120).toFixed(2)}`
          // Sideways only: how hard the feet have to push to bend the path
          const g = (Math.abs(vx * b.vz - vz * b.vx) / Math.max(b.speed, 0.1)) * 12
          vx = b.vx
          vz = b.vz
          joints.forEach((j, k) => {
            const speed = j.quaternion.angleTo(last[k]) * 120
            last[k].copy(j.quaternion)
            if (i > 120) assert.ok(speed < 40, `${j.name} snaps at ${speed.toFixed(0)}: ${where}`)
          })
          if (i < 120) continue
          assert.ok(g < 2, `cornering at ${g.toFixed(1)} g: ${where}`)
          const m = look()
          assert.ok(m.gap > 0.055, `legs ${m.gap.toFixed(3)} m apart: ${where}`)
          // At 10 rad/s the stick laps the runner and reverses the turn mid-stride. The knees can
          // then overlap seen from the front while they are a stride apart, so only gap counts.
          if (spin < 10)
            assert.ok(m.knees > -0.02, `knees crossed by ${m.knees.toFixed(3)}: ${where}`)
          assert.ok(m.twist < 0.8, `shoe twisted ${m.twist.toFixed(2)}: ${where}`)
        }
      }
})
