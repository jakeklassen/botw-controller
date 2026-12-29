import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Group, Mesh, MeshStandardMaterial } from 'three'
import { weightToes } from './skin.ts'

const cloth = new MeshStandardMaterial({ color: '#3d4a52', roughness: 0.8 }),
  shell = new MeshStandardMaterial({ color: '#d8b24a', roughness: 0.6 }),
  pale = new MeshStandardMaterial({ color: '#f1eee6', roughness: 0.7 }),
  mark = new MeshStandardMaterial({ color: '#b9543c', roughness: 0.7 })

export async function loadFigure() {
  const { scene } = await new GLTFLoader().loadAsync('mannequin.glb')
  weightToes(scene)
  const root = new Group()
  root.add(scene)
  return { root, scene }
}
// The right forearm and shin are marked so left and right read apart in motion.
export function dress(scene: Group) {
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return
    o.castShadow = true
    o.receiveShadow = true
    o.frustumCulled = false
    o.material = /Torso/.test(o.name)
      ? shell
      : /Right_(Lower_Arm|Leg)/.test(o.name)
        ? mark
        : /Head|Upper_Arm|Hand/.test(o.name)
          ? pale
          : cloth
  })
}
