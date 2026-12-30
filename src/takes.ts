import { idleInput, spawn, type Body, type Input } from './controller.ts'
import { heightAt } from './terrain.ts'

// Scripted inputs. The same takes drive the review sheets and the tests.
export type Take = {
  seconds: number
  start?: { x: number; z: number; yaw: number }
  input: (t: number) => Partial<Input>
}
const right = (x = 1) => ({ x, z: 0 })
const press = (t: number, at: number, hold = 0.35) => ({
  jump: t >= at && t < at + 1 / 119,
  jumpHeld: t >= at && t < at + hold,
})
const east = { x: 0, z: 6.5, yaw: Math.PI / 2 }

// Tapping a direction over and over
const taps = (on: number, off: number): Take => ({
  seconds: 3,
  start: east,
  input: (t) => (t > 0.3 && (t - 0.3) % (on + off) < on ? right() : {}),
})

export const takes: Record<string, Take> = {
  tapquick: taps(0.06, 0.1),
  tap: taps(0.1, 0.13),
  taprun: taps(0.13, 0.13),
  tapslow: taps(0.12, 0.28),
  idle: { seconds: 6, input: () => ({}) },
  walk: { seconds: 4, start: { ...east, x: -6 }, input: () => right(0.5) },
  run: { seconds: 3, start: { ...east, x: -12 }, input: () => right() },
  sprint: { seconds: 3.4, start: { ...east, x: -16 }, input: () => ({ ...right(), sprint: 1 }) },
  start: { seconds: 1.4, start: east, input: (t) => (t > 0.2 ? right() : {}) },
  stop: { seconds: 2.6, start: { ...east, x: -6 }, input: (t) => (t < 1.3 ? right() : {}) },
  sprintstop: {
    seconds: 3,
    start: { ...east, x: -10 },
    input: (t) => (t < 1.7 ? { ...right(), sprint: 1 } : {}),
  },
  reverse: { seconds: 3, start: { ...east, x: -4 }, input: (t) => right(t < 1.2 ? 1 : -1) },
  reverse2: { seconds: 3, start: { ...east, x: -4 }, input: (t) => right(t < 1.5 ? 1 : -1) },
  // As on a keyboard, with a moment between letting go of one key and pressing the other
  keyreverse: {
    seconds: 3,
    start: { ...east, x: -6 },
    input: (t) => (t < 1.44 ? right() : t < 1.47 ? {} : right(-1)),
  },
  // Changing his mind over and over
  flips: {
    seconds: 3,
    start: { ...east, x: -6 },
    input: (t) => {
      const u = (t - 1.48) % 0.24
      return t < 1.48
        ? { ...right(), sprint: 1 }
        : u < 0.04
          ? {}
          : right((t - 1.48) % 0.48 < 0.24 ? -1 : 1)
    },
  },
  sprintkeyreverse: {
    seconds: 3,
    start: { ...east, x: -6 },
    input: (t) =>
      t < 1.64 ? { ...right(), sprint: 1 } : t < 1.74 ? {} : { ...right(-1), sprint: 1 },
  },
  sprintreverse: {
    seconds: 3.4,
    start: { ...east, x: -10 },
    input: (t) => ({ ...right(t < 1.6 ? 1 : -1), sprint: 1 }),
  },
  carve: {
    seconds: 3,
    start: { ...east, x: -5 },
    input: (t) => (t < 1.35 ? right() : { x: -0.64, z: -0.77 }),
  },
  circle: {
    seconds: 5,
    start: { ...east, x: -4 },
    input: (t) => ({
      x: Math.cos(Math.max(0, t - 0.8) * 3.2),
      z: -Math.sin(Math.max(0, t - 0.8) * 3.2),
    }),
  },
  curve: {
    seconds: 4,
    start: { ...east, x: -4 },
    input: (t) => {
      const a = Math.max(0, t - 0.8) * 2.4
      return { x: Math.cos(a), z: -Math.sin(a) }
    },
  },
  corner: {
    seconds: 2.4,
    start: { ...east, x: -5 },
    input: (t) => (t < 1.1 ? right() : { x: 0, z: -1 }),
  },
  about: { seconds: 2, start: east, input: (t) => (t > 0.3 && t < 0.42 ? right(-0.3) : {}) },
  hop: { seconds: 1.7, start: east, input: (t) => press(t, 0.3) },
  jump: {
    seconds: 2.4,
    start: { ...east, x: -5 },
    input: (t) => ({ ...right(), ...press(t, 0.95) }),
  },
  sprintjump: {
    seconds: 3,
    start: { ...east, x: -10 },
    input: (t) => ({ ...right(), sprint: 1, ...press(t, 1.4) }),
  },
  uphill: { seconds: 3, start: { x: 10, z: 7, yaw: Math.PI }, input: () => ({ x: 0, z: -1 }) },
  downhill: { seconds: 2.2, start: { x: 10, z: -5, yaw: Math.PI }, input: () => ({ x: 0, z: -1 }) },
  downgentle: { seconds: 2, start: { x: 10, z: -5.5, yaw: 0 }, input: () => ({ x: 0, z: 1 }) },
  downjog: {
    seconds: 2.6,
    start: { x: 10, z: -5, yaw: Math.PI },
    input: () => ({ x: 0, z: -0.75 }),
  },
  slopestand: { seconds: 2, start: { x: 10, z: 0, yaw: Math.PI / 2 }, input: () => ({}) },
  stairs: { seconds: 2.6, start: { x: 17, z: 6, yaw: Math.PI }, input: () => ({ x: 0, z: -0.8 }) },
  stairswalk: {
    seconds: 4,
    start: { x: 17, z: 5, yaw: Math.PI },
    input: () => ({ x: 0, z: -0.5 }),
  },
  stairsdown: { seconds: 2.4, start: { x: 17, z: -2, yaw: 0 }, input: () => ({ x: 0, z: 1 }) },
  stairsdownwalk: {
    seconds: 5,
    start: { x: 17, z: -0.8, yaw: 0 },
    input: () => ({ x: 0, z: 0.5 }),
  },
  // Let go halfway down and stand on a tread
  stairsstop: {
    seconds: 4,
    start: { x: 17, z: -0.8, yaw: 0 },
    input: (t) => (t < 1.9 ? { x: 0, z: 0.5 } : {}),
  },
  mounds: { seconds: 4, start: { x: -9, z: 17, yaw: Math.PI / 2 }, input: () => right() },
  drop: {
    seconds: 2.6,
    start: { x: -17.6, z: -12.6, yaw: 0 },
    input: (t) => (t < 0.9 ? { x: 0, z: 1 } : {}),
  },
}

export function begin(take: Take): Body {
  const b = spawn()
  if (take.start) {
    b.x = take.start.x
    b.z = take.start.z
    b.y = heightAt(b.x, b.z)
    b.yaw = b.heading = b.goalYaw = take.start.yaw
  }
  return b
}
export const inputAt = (take: Take, t: number): Input => ({ ...idleInput, ...take.input(t) })
