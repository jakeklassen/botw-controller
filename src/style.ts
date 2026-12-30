import { Euler, Matrix4, Quaternion, Vector3 } from 'three'

// Who is running. The capture supplies footfall timing and the path of the feet. This decides
// everything that makes it a character: drive, open elbows, loose shoulders, high heels.
// Poses are written by hand. Arm directions are for the left side: +x out, +y up, +z ahead.
type Dir = readonly [number, number, number]
export type Style = {
  // Forward pitch of pelvis, spine and chest in radians
  pitch: readonly [number, number, number, number]
  // Swing each way: chest turn, pelvis turn, shoulder tilt, pelvis tilt
  chestTurn: number
  pelvisTurn: number
  shoulders: number
  pelvisTilt: number
  // Extra height of the foot as it folds through, in metres
  kick: number
  // Multiplies the rise and fall of the pelvis
  bounce: number
  sink: number
  // Arm ahead, passing back, behind, passing forward: upper arm then forearm
  arm: readonly (readonly [Dir, Dir])[]
}
export const styles: Record<'walk' | 'jog' | 'run' | 'sprint', Style> = {
  walk: {
    pitch: [0.0, 0.03, 0.04, 0.05],
    chestTurn: 0.15,
    pelvisTurn: 0.1,
    shoulders: 0.03,
    pelvisTilt: 0.05,
    kick: 0.03,
    bounce: 1.25,
    sink: 0.012,
    arm: [
      [
        [0.36, -0.92, 0.2],
        [0.05, -0.78, 0.62],
      ],
      [
        [0.36, -0.93, -0.06],
        [0.16, -0.93, 0.34],
      ],
      [
        [0.38, -0.86, -0.36],
        [0.24, -0.97, 0.02],
      ],
      [
        [0.36, -0.92, -0.12],
        [0.14, -0.95, 0.28],
      ],
    ],
  },
  jog: {
    pitch: [0.2, 0.25, 0.31, 0.36],
    chestTurn: 0.38,
    pelvisTurn: 0.16,
    shoulders: 0.17,
    pelvisTilt: 0.1,
    kick: 0.13,
    bounce: 1.3,
    sink: 0.015,
    arm: [
      [
        [0.58, -0.8, 0.12],
        [-0.3, -0.22, 0.92],
      ],
      [
        [0.52, -0.84, -0.18],
        [0.06, -0.62, 0.78],
      ],
      [
        [0.56, -0.38, -0.74],
        [0.16, -0.97, 0.12],
      ],
      [
        [0.48, -0.8, -0.36],
        [0.04, -0.8, 0.6],
      ],
    ],
  },
  run: {
    pitch: [0.31, 0.38, 0.46, 0.53],
    chestTurn: 0.48,
    pelvisTurn: 0.19,
    shoulders: 0.24,
    pelvisTilt: 0.14,
    kick: 0.21,
    bounce: 1.45,
    sink: 0.02,
    arm: [
      [
        [0.64, -0.75, 0.16],
        [-0.36, -0.06, 0.93],
      ],
      [
        [0.56, -0.8, -0.2],
        [0.06, -0.55, 0.83],
      ],
      [
        [0.6, -0.1, -0.8],
        [0.18, -0.97, 0.1],
      ],
      [
        [0.5, -0.74, -0.44],
        [0.05, -0.82, 0.57],
      ],
    ],
  },
  sprint: {
    pitch: [0.5, 0.72, 0.92, 1.04],
    chestTurn: 0.66,
    pelvisTurn: 0.26,
    shoulders: 0.36,
    pelvisTilt: 0.2,
    kick: 0.22,
    bounce: 1.7,
    sink: 0.02,
    arm: [
      [
        [0.5, -0.45, 0.74],
        [-0.05, 0.3, 0.95],
      ],
      [
        [0.56, -0.8, 0.1],
        [0.25, -0.7, 0.66],
      ],
      [
        [0.62, 0.22, -0.75],
        [0.5, -0.24, -0.83],
      ],
      [
        [0.56, -0.62, -0.55],
        [0.2, -0.97, 0.05],
      ],
    ],
  },
}

// Running a curve is its own way of running, not a straight run tipped over. Added on top of
// the stride at full lean, in radians. The chest opens into the turn, the inside arm stays low
// and close, the outside arm reaches wide and round, and the head stays nearly level.
export const bend = {
  pelvisTurn: 0.1,
  chestTurn: 0.2,
  chestRoll: 0.12,
  chestPitch: 0.06,
  headRoll: 0.55,
  inside: { open: -0.2, across: -0.12, fold: 0.22 },
  outside: { open: 0.34, across: 0.2, fold: -0.16 },
}

const euler = new Euler()
export const turn = (out: Quaternion, x: number, y: number, z: number) =>
  out.setFromEuler(euler.set(x, y, z, 'YXZ'))
// Left arm furthest ahead: halfway between left toe-off and right contact
const ahead = 0.31
export const swing = (p: number) => Math.cos(2 * Math.PI * (p - ahead))

export function trunk(s: Style, p: number, out: Quaternion[]) {
  // The pelvis starts each swing, the chest answers and the shoulders finish it
  const w = swing(p),
    early = swing(p + 0.04),
    late = swing(p - 0.02)
  turn(out[0], s.pitch[0], s.pelvisTurn * early, s.pelvisTilt * early)
  turn(out[1], s.pitch[1], -0.25 * s.chestTurn * w, 0.45 * s.pelvisTilt * w)
  turn(out[2], s.pitch[2], -0.65 * s.chestTurn * w, -0.3 * s.shoulders * w)
  turn(out[3], s.pitch[3], -1.2 * s.chestTurn * late, -s.shoulders * late)
}

// Smooth loop through the four arm poses
function loop(s: Style, part: 0 | 1, t: number, out: Vector3) {
  const f = (((t % 1) + 1) % 1) * 4,
    i = Math.floor(f),
    u = f - i
  const k = (n: number) => s.arm[(i + n + 4) % 4][part]
  const [a, b, c, d] = [k(-1), k(0), k(1), k(2)]
  const at = (j: 0 | 1 | 2) =>
    0.5 *
    (2 * b[j] +
      (c[j] - a[j]) * u +
      (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u +
      (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u)
  return out.set(at(0), at(1), at(2)).normalize()
}
const up = new Vector3(),
  fore = new Vector3(),
  X = new Vector3(),
  Y = new Vector3(),
  Z = new Vector3(),
  m = new Matrix4()
// Bones point along x at rest and the elbow folds towards z
export function limb(side: number, upper: Vector3, lower: Vector3, a: Quaternion, b: Quaternion) {
  X.copy(upper).multiplyScalar(side)
  Z.copy(lower).addScaledVector(upper, -lower.dot(upper)).normalize()
  Y.crossVectors(Z, X).normalize()
  a.setFromRotationMatrix(m.makeBasis(X, Y, Z))
  X.copy(lower).multiplyScalar(side)
  Z.crossVectors(X, Y)
  b.setFromRotationMatrix(m.makeBasis(X, Y, Z))
}
export function arm(s: Style, side: number, p: number, out: Quaternion[]) {
  const t = p - ahead - (side < 0 ? 0.5 : 0)
  // The forearm and hand trail the upper arm
  loop(s, 0, t, up)
  loop(s, 1, t - 0.035, fore)
  up.x *= side
  fore.x *= side
  limb(side, up, fore, out[0], out[1])
  out[2].copy(out[1])
}
// How much further the foot folds up, over the swing
export const fold = (u: number) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u ** 0.8) ** 2)
