// The earlier rig can layer a weapon pose. This project never supplies one.
export type ActionPose = {
  arm: number
  forearm: number
  yaw: number
  twist: number
  crouch: number
  tilt: number
  load: number
  guard: number
  weight: number
} | null
