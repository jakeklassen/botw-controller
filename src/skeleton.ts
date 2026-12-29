import { readFileSync } from 'node:fs'
import { Bone } from 'three'

// The real skeleton, read straight from the GLB so no browser is needed
export function skeleton() {
  const file = readFileSync(new URL('../public/mannequin.glb', import.meta.url))
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as {
    nodes: { name: string; translation?: number[]; children?: number[]; mesh?: number }[]
  }
  const bones = json.nodes.map((n) => {
    const b = new Bone()
    b.name = n.name
    if (n.translation) b.position.fromArray(n.translation)
    return b
  })
  json.nodes.forEach((n, i) => n.children?.forEach((c) => bones[i].add(bones[c])))
  return bones[0]
}
