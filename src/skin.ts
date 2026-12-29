import type { BufferAttribute, Object3D, SkinnedMesh } from 'three'

// The source mannequin has a toe joint but its shoes ignore it. Share the front
// of each shoe with that joint so the ball stays down as the heel comes up.
export function weightToes(scene: Object3D) {
  for (const side of ['Left', 'Right']) {
    const mesh = scene.getObjectByName(side + '_Leg') as SkinnedMesh | undefined
    if (!mesh?.isSkinnedMesh || mesh.userData.toes) continue
    mesh.userData.toes = true
    const names = mesh.skeleton.bones.map((b) => b.name)
    const footIndex = names.findIndex((n) => n.endsWith(side + 'Foot')),
      toeIndex = names.findIndex((n) => n.endsWith(side + 'ToeBase'))
    const pos = mesh.geometry.getAttribute('position'),
      joints = mesh.geometry.getAttribute('skinIndex') as BufferAttribute,
      weights = mesh.geometry.getAttribute('skinWeight') as BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, (pos.getZ(i) - 0.055) / 0.04))
      if (!t || pos.getY(i) > 0.12) continue
      for (let k = 0; k < 4; k++) {
        if (joints.getComponent(i, k) !== footIndex || !weights.getComponent(i, k)) continue
        const w = weights.getComponent(i, k)
        const free = [0, 1, 2, 3].find((n) => n !== k && !weights.getComponent(i, n))
        if (free === undefined) break
        const share = t * t * (3 - 2 * t)
        weights.setComponent(i, k, w * (1 - share))
        joints.setComponent(i, free, toeIndex)
        weights.setComponent(i, free, w * share)
        break
      }
    }
    joints.needsUpdate = weights.needsUpdate = true
  }
}
