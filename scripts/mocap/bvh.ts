import { readFileSync } from 'node:fs'
import { Quaternion, Vector3 } from 'three'

// Reader for the CMU motion capture library in BVH form. Frame 0 is a T-pose.
export type Joint = {
  name: string
  parent: number
  offset: Vector3
  channels: string[]
  at: number
}
export type Take = {
  joints: Joint[]
  frames: number
  dt: number
  // World rotation change since the T-pose, and world position in metres
  sample: (frame: number) => { q: Quaternion[]; p: Vector3[] }
  index: (name: string) => number
}
// CMU skeletons are stored in inches divided by 0.45
export const metres = 0.0254 / 0.45
const axes = { X: new Vector3(1, 0, 0), Y: new Vector3(0, 1, 0), Z: new Vector3(0, 0, 1) }

export function readBvh(path: string): Take {
  const [head, body] = readFileSync(path, 'utf8').split(/MOTION\s*\n/)
  const joints: Joint[] = []
  const stack: number[] = []
  let current = -1,
    at = 0
  for (const raw of head.split('\n')) {
    const w = raw.trim().split(/\s+/)
    if (w[0] === 'ROOT' || w[0] === 'JOINT' || w[0] === 'End') {
      joints.push({
        name: w[0] === 'End' ? 'End' : w[1],
        parent: stack.at(-1) ?? -1,
        offset: new Vector3(),
        channels: [],
        at: 0,
      })
      current = joints.length - 1
    } else if (w[0] === '{') stack.push(current)
    else if (w[0] === '}') stack.pop()
    else if (w[0] === 'OFFSET')
      joints[current].offset.set(+w[1], +w[2], +w[3]).multiplyScalar(metres)
    else if (w[0] === 'CHANNELS') {
      joints[current].channels = w.slice(2)
      joints[current].at = at
      at += +w[1]
    }
  }
  const lines = body.trim().split('\n')
  const dt = +lines[1].split(':')[1]
  const rows = lines.slice(2).map((l) => Float64Array.from(l.trim().split(/\s+/), Number))
  function solve(row: Float64Array) {
    const q: Quaternion[] = [],
      p: Vector3[] = [],
      t = new Quaternion()
    joints.forEach((j, i) => {
      const local = new Quaternion(),
        move = new Vector3()
      j.channels.forEach((c, k) => {
        const v = row[j.at + k]
        const axis = c[0] as 'X' | 'Y' | 'Z'
        if (c.endsWith('position')) move[axis.toLowerCase() as 'x'] = v * metres
        else local.multiply(t.setFromAxisAngle(axes[axis], (v * Math.PI) / 180))
      })
      if (j.parent < 0) {
        q[i] = local
        p[i] = move
      } else {
        q[i] = q[j.parent].clone().multiply(local)
        p[i] = j.offset.clone().applyQuaternion(q[j.parent]).add(p[j.parent])
      }
    })
    return { q, p }
  }
  const bind = solve(rows[0]).q.map((q) => q.invert())
  return {
    joints,
    frames: rows.length - 1,
    dt,
    index: (name) => joints.findIndex((j) => j.name === name),
    sample(frame) {
      const s = solve(rows[Math.min(rows.length - 1, Math.max(1, frame + 1))])
      s.q.forEach((q, i) => q.multiply(bind[i]))
      return s
    },
  }
}
