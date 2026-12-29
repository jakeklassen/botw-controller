import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advance, defaults, idleInput, type Body } from './controller.ts'
import { begin, inputAt, takes } from './takes.ts'

function play(name: string, each: (b: Body, t: number) => void) {
  const b = begin(takes[name])
  for (let i = 0; i < takes[name].seconds * 120; i++) {
    advance(b, inputAt(takes[name], i / 120), defaults, 1 / 120)
    each(b, i / 120)
  }
  return b
}
test('movement answers on the first tick and reaches a run within 0.25 s', () => {
  let first = 0,
    full = 0
  play('start', (b, t) => {
    if (!first && b.speed > 0) first = t
    if (!full && b.speed > defaults.run * 0.95) full = t
  })
  assert.ok(first - 0.2 < 0.017 && full - 0.2 < 0.25, `${first} ${full}`)
})
test('a full reversal plants, turns and is back at speed within 0.45 s', () => {
  let skid = false,
    back = 0
  play('reverse', (b, t) => {
    skid ||= b.skid
    if (!back && b.vx < -defaults.run * 0.95) back = t
  })
  assert.ok(skid && back > 1.2 && back - 1.2 < 0.45, String(back))
})
test('release stops in under a metre', () => {
  let from = 0
  const b = play('stop', (b, t) => void (t < 1.3 && (from = b.x)))
  assert.ok(b.speed === 0 && b.x - from < 1, String(b.x - from))
})
test('jump height matches the tuning value and a tap is lower', () => {
  const peak = (held: number) => {
    const b = begin(takes.hop)
    let top = 0
    for (let i = 0; i < 160; i++) {
      advance(b, { ...idleInput, jump: i === 0, jumpHeld: i < held }, defaults, 1 / 120)
      top = Math.max(top, b.y)
    }
    return top
  }
  assert.ok(Math.abs(peak(99) - defaults.jump) < 0.03, String(peak(99)))
  assert.ok(peak(5) < defaults.jump * 0.7, String(peak(5)))
})
test('stairs and slopes never throw the body into the air on the way up', () => {
  for (const n of ['stairs', 'stairswalk', 'uphill'])
    play(n, (b, t) => assert.ok(b.grounded, n + ' ' + t))
})
