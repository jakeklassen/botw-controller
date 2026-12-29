import { Quaternion, Vector3, type Object3D } from 'three'

// Is this a pose a body could be in? Measured on the solved skeleton.
const P = 'QuickRigCharacter_'
const v = () => new Vector3()
function gap(a: Vector3, b: Vector3, c: Vector3, d: Vector3) {
  // Closest distance between two segments, sampled finely enough for limbs
  let best = 9
  const p = v(),
    q = v()
  for (let i = 0; i <= 8; i++)
    for (let k = 0; k <= 8; k++)
      best = Math.min(best, p.lerpVectors(a, b, i / 8).distanceTo(q.lerpVectors(c, d, k / 8)))
  return best
}
export function anatomy(root: Object3D) {
  const get = (n: string) => root.getObjectByName(P + n)!
  const hips = get('Hips')
  const legs = ['Left', 'Right'].map((s) => ({
    hip: get(s + 'UpLeg'),
    knee: get(s + 'Leg'),
    foot: get(s + 'Foot'),
    h: v(),
    k: v(),
    a: v(),
    q: new Quaternion(),
    f: new Quaternion(),
  }))
  const pelvis = new Quaternion(),
    x = v(),
    z = v(),
    t = v()
  return () => {
    root.updateMatrixWorld(true)
    hips.getWorldQuaternion(pelvis)
    for (const l of legs) {
      l.hip.getWorldPosition(l.h)
      l.knee.getWorldPosition(l.k)
      l.foot.getWorldPosition(l.a)
      l.hip.getWorldQuaternion(l.q)
      l.foot.getWorldQuaternion(l.f)
    }
    const [L, R] = legs
    x.set(1, 0, 0).applyQuaternion(pelvis)
    const inv = pelvis.clone().invert()
    // Left minus right, across the pelvis. Negative means that joint has crossed over.
    const across = (a: Vector3, b: Vector3) => t.subVectors(a, b).dot(x)
    // Angle between where the knee points and where the shoe points, seen from above
    const twist = (l: (typeof legs)[0]) => {
      const shin = new Quaternion()
      l.knee.getWorldQuaternion(shin)
      z.set(0, 0, 1).applyQuaternion(shin.invert().multiply(l.f))
      return Math.hypot(z.x, z.z) < 0.3 ? 0 : Math.abs(Math.atan2(z.x, Math.abs(z.z)))
    }
    // How far the thigh turns out or in relative to the pelvis
    const hipTurn = (l: (typeof legs)[0]) => {
      z.set(1, 0, 0).applyQuaternion(l.q).applyQuaternion(inv)
      return Math.abs(Math.atan2(-z.z, z.x))
    }
    return {
      gap: Math.min(
        gap(L.k, L.a, R.k, R.a),
        gap(L.h.clone().lerp(L.k, 0.5), L.k, R.h.clone().lerp(R.k, 0.5), R.k),
        gap(L.k, L.a, R.h.clone().lerp(R.k, 0.5), R.k),
        gap(R.k, R.a, L.h.clone().lerp(L.k, 0.5), L.k),
      ),
      knees: across(L.k, R.k),
      ankles: across(L.a, R.a),
      twist: Math.max(twist(L), twist(R)),
      hipTurn: Math.max(hipTurn(L), hipTurn(R)),
    }
  }
}
export type Anatomy = ReturnType<ReturnType<typeof anatomy>>
