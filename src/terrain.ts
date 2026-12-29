// An original gray-box course. Metres, Y up, the player starts at the origin facing -Z.
export type Solid = {
  x: number
  z: number
  w: number
  d: number
  h: number
  // Height at the far (+axis) edge. Omit for a level top.
  h2?: number
  axis?: 'x' | 'z'
}
export type Mound = { x: number; z: number; r: number; h: number }

export const arena = 32
export const stepUp = 0.36

const stairs = Array.from({ length: 10 }, (_, i) => ({
  x: 17,
  z: 3.8 - i * 0.36,
  w: 3,
  d: 0.37,
  h: 0.18 * (i + 1),
}))

export const solids: Solid[] = [
  // Gentle climb, plateau, steep descent
  { x: 10, z: 0, w: 4, d: 8, h: 2.4, h2: 0, axis: 'z' },
  { x: 10, z: -6.5, w: 4, d: 5, h: 2.4 },
  { x: 10, z: -11.1, w: 4, d: 4.2, h: 0, h2: 2.4, axis: 'z' },
  ...stairs,
  { x: 17, z: -1.85, w: 3, d: 4.8, h: 1.8 },
  { x: 14, z: -4.5, w: 4.1, d: 1.6, h: 1.8, h2: 1.8, axis: 'x' },
  // Hop line
  { x: -8, z: 2, w: 3.4, d: 3, h: 0.45 },
  { x: -8, z: -2.6, w: 3.4, d: 3, h: 0.9 },
  { x: -8, z: -7.4, w: 3.4, d: 3, h: 1.4 },
  { x: -8, z: -12.6, w: 3.4, d: 3.4, h: 2.2 },
  { x: -13, z: -12.6, w: 3.4, d: 3.4, h: 3.2 },
  { x: -17.6, z: -12.6, w: 3, d: 3.4, h: 4.4 },
  // Side slope for contouring
  { x: -18, z: 2, w: 7, d: 12, h: 2.2, h2: 0, axis: 'x' },
]
export const mounds: Mound[] = [
  { x: -4, z: 17, r: 3.4, h: 1.1 },
  { x: 2.5, z: 14.5, r: 2.6, h: 0.65 },
  { x: 5, z: 20, r: 4.2, h: 1.7 },
  { x: -1, z: 23, r: 3, h: 0.8 },
  { x: 10.5, z: 15, r: 3, h: 0.9 },
]

export function topOf(s: Solid, x: number, z: number) {
  if (s.h2 === undefined) return s.h
  const t = s.axis === 'x' ? (x - s.x) / s.w + 0.5 : (z - s.z) / s.d + 0.5
  return s.h + (s.h2 - s.h) * Math.min(1, Math.max(0, t))
}
export function mound(x: number, z: number) {
  let h = 0
  for (const m of mounds) {
    const d = Math.hypot(x - m.x, z - m.z) / m.r
    if (d < 1) h += m.h * (1 - d * d) ** 2
  }
  return h
}
export function heightAt(x: number, z: number) {
  if (Math.abs(x) > arena || Math.abs(z) > arena) return 50
  let h = mound(x, z)
  for (const s of solids)
    if (Math.abs(x - s.x) <= s.w / 2 && Math.abs(z - s.z) <= s.d / 2)
      h = Math.max(h, topOf(s, x, z))
  return h
}
// Height a whole shoe rests at. Across a step edge the ball or heel takes the upper tread.
export function supportAt(x: number, z: number, yaw: number) {
  const h = heightAt(x, z)
  let top = h
  for (const d of [-0.05, 0.06, 0.13]) {
    const rise = heightAt(x + Math.sin(yaw) * d, z + Math.cos(yaw) * d) - h
    if (rise > Math.abs(d) * 1.1 + 0.02 && rise < stepUp) top = Math.max(top, h + rise)
  }
  return top
}
export type Vec = { x: number; y: number; z: number }
// Slope under a foot. An edge or a riser reads as level so a shoe never tips into a wall.
export function normalAt(x: number, z: number): Vec {
  const e = 0.05
  const slope = (a: number, b: number) => {
    const g = (a - b) / (2 * e)
    return Math.abs(g) > 1.1 ? 0 : g
  }
  const gx = slope(heightAt(x + e, z), heightAt(x - e, z))
  const gz = slope(heightAt(x, z + e), heightAt(x, z - e))
  const l = Math.hypot(gx, 1, gz)
  return { x: -gx / l, y: 1 / l, z: -gz / l }
}
