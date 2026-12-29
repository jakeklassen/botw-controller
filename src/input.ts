import { button, type Pad } from './gamepad.ts'
export function controls(canvas: HTMLCanvasElement, reset: () => void) {
  const keys = new Set<string>()
  let jump = false,
    dragging = false
  const view = { yaw: 0, pitch: 0.27, distance: 4.6 }
  function down(e: KeyboardEvent) {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.code === 'Space') {
      e.preventDefault()
      jump = true
    }
    if (e.code.startsWith('Arrow') && !(e.target instanceof HTMLInputElement)) e.preventDefault()
    if (e.code === 'KeyR') reset()
    keys.add(e.code)
  }
  function up(e: KeyboardEvent) {
    keys.delete(e.code)
  }
  function clear() {
    keys.clear()
    jump = false
    dragging = false
  }
  function drag(e: PointerEvent) {
    canvas.setPointerCapture(e.pointerId)
    dragging = true
  }
  function release() {
    dragging = false
  }
  function move(e: PointerEvent) {
    if (dragging) {
      view.yaw -= e.movementX * 0.005
      view.pitch += e.movementY * 0.005
    }
  }
  function zoom(e: WheelEvent) {
    view.distance = Math.min(10, Math.max(2.6, view.distance + e.deltaY * 0.004))
  }
  window.addEventListener('keydown', down)
  window.addEventListener('keyup', up)
  window.addEventListener('blur', clear)
  canvas.addEventListener('pointerdown', drag)
  canvas.addEventListener('lostpointercapture', release)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('wheel', zoom)
  return {
    view,
    read(dt: number, pad: Pad, heading: number) {
      if (pad.pressed & button.rightStick) {
        view.yaw = heading - Math.PI
        view.pitch = 0.27
      }
      view.yaw -= pad.look.x * dt * 3
      view.pitch = Math.min(1.26, Math.max(-0.08, view.pitch + pad.look.y * dt * 2))
      view.distance = Math.min(10, Math.max(2.6, view.distance + pad.zoom * dt * 5))
      const key = (s: string, arrow: string) => Number(keys.has(s) || keys.has(arrow))
      const x = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft') + pad.move.x,
        z = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp') + pad.move.y
      const trigger = jump || !!(pad.pressed & button.south)
      const looking = dragging || pad.look.x !== 0 || pad.look.y !== 0
      jump = false
      return {
        looking,
        yaw: view.yaw,
        x,
        z,
        trigger,
        jumpHeld: keys.has('Space') || pad.jumpHeld,
        sprint: keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : pad.sprint,
        walk: keys.has('KeyC'),
      }
    },
    dispose() {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
      canvas.removeEventListener('pointerdown', drag)
      canvas.removeEventListener('lostpointercapture', release)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('wheel', zoom)
    },
  }
}
