import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Bone, Quaternion, Vector3 } from 'three'
import { skeleton } from './skeleton.ts'
import { createAnimator } from './animator.ts'
import { advance, defaults } from './controller.ts'
import { begin, inputAt, takes } from './takes.ts'
import { heightAt } from './terrain.ts'

export function measure(name: string) {
  const root = skeleton(),
    take = takes[name],
    b = begin(take),
    a = createAnimator(root)
  a.reset(b)
  const joints: Bone[] = []
  root.traverse((o) => void (o instanceof Bone && joints.push(o)))
  const legs = joints.filter((j) => /(UpLeg|Leg|Foot)$/.test(j.name))
  const feet = ['Left', 'Right'].map((s) => root.getObjectByName(`QuickRigCharacter_${s}Foot`)!)
  const last = new Map(joints.map((j) => [j, new Quaternion()]))
  const now = new Quaternion(),
    p = new Vector3()
  const out = {
    miss: 0,
    missAt: 0,
    slide: 0,
    slideAt: 0,
    skid: 0,
    body: 0,
    bodyAt: '',
    leg: 0,
    legAt: '',
    under: 0,
    underAt: 0,
    hip: 0,
    hipAt: 0,
  }
  const contact = [0, 1].map(() => null as null | { x: number; z: number })
  let hip = 0
  for (let i = 0; i < take.seconds * 120; i++) {
    const t = i / 120
    advance(b, inputAt(take, t), defaults, 1 / 120)
    a.tick(b, 1 / 120)
    root.position.set(b.x, b.y, b.z)
    root.rotation.y = b.yaw
    root.updateMatrixWorld(true)
    a.state.feet.forEach((f, k) => {
      feet[k].getWorldPosition(p)
      const miss = p.distanceTo(new Vector3(f.ankle.x, f.ankle.y, f.ankle.z))
      if (f.planted && miss > out.miss) [out.miss, out.missAt] = [miss, t]
      const under = heightAt(p.x, p.z) + 0.05 - p.y
      if (under > out.under) [out.under, out.underAt] = [under, t]
      const c = contact[k]
      if (f.planted && c) {
        const d =
          Math.hypot(
            f.at.x + Math.sin(f.yaw) * 0.103 - c.x,
            f.at.z + Math.cos(f.yaw) * 0.103 - c.z,
          ) * 120
        // A skid is meant to slide, but never faster than the body
        if (b.skid) out.skid = Math.max(out.skid, d - b.speed - 0.3)
        // Spinning round on the spot takes the feet along, never faster than the body turns
        else if (a.state.carry > 0) out.skid = Math.max(out.skid, d - Math.abs(b.yawRate) * 0.6)
        else if (d > out.slide) [out.slide, out.slideAt] = [d, t]
      }
      contact[k] = f.planted
        ? { x: f.at.x + Math.sin(f.yaw) * 0.103, z: f.at.z + Math.cos(f.yaw) * 0.103 }
        : null
    })
    for (const j of joints) {
      j.getWorldQuaternion(now)
      const w = (now.angleTo(last.get(j)!) * 120) | 0
      last.get(j)!.copy(now)
      if (i < 2) continue
      const key = legs.includes(j) || /Toe/.test(j.name) ? 'leg' : 'body'
      if (w > out[key]) {
        out[key] = w
        out[`${key}At`] = `${t.toFixed(2)} ${j.name.replace('QuickRigCharacter_', '')}`
      }
    }
    const y = root.getObjectByName('QuickRigCharacter_Hips')!.getWorldPosition(p).y
    if (i > 1 && Math.abs(y - hip) * 120 > out.hip)
      [out.hip, out.hipAt] = [Math.abs(y - hip) * 120, t]
    hip = y
  }
  return out
}

if (process.argv.includes('--table') || process.env.TABLE) {
  for (const name of Object.keys(takes)) {
    const m = measure(name)
    console.log(
      name.padEnd(11),
      Object.entries(m)
        .map(([k, v]) => `${k} ${typeof v === 'number' ? v.toFixed(3) : v}`)
        .join('  '),
    )
  }
}
const names = Object.keys(takes)
test('a planted foot never slides, in any take', () => {
  for (const n of names) assert.ok(measure(n).slide < 0.01, n + ' ' + measure(n).slide)
})
test('the leg reaches every contact', () => {
  for (const n of names) assert.ok(measure(n).miss < 0.06, n + ' ' + measure(n).miss)
})
test('no joint snaps: flat ground stays under 60 rad/s, terrain and drops under 90', () => {
  for (const n of names) {
    const m = measure(n)
    const limit = /stairs|mounds|hill|drop|sprintjump/.test(n) ? 90 : 60
    assert.ok(
      m.leg < limit && m.body < limit,
      `${n} leg ${m.leg} at ${m.legAt}, body ${m.body} at ${m.bodyAt}`,
    )
  }
})
test('feet stay above the floor', () => {
  for (const n of names) assert.ok(measure(n).under < 0.05, n + ' ' + measure(n).under)
})
