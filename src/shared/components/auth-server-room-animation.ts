import {
  RACK_HEIGHT, VIEW, hazeAt, lightArrival, project,
  type Point3, type PortRow, type ServerRoom,
} from './auth-server-room-drawing'

/** Every light is on and steady from this second on. */
const SETTLED = 7

let startedAt: number | undefined

/** The lights come on once per page load; later auth steps join the same clock. */
export function secondsSinceStart(now = performance.now()): number {
  startedAt ??= now
  return (now - startedAt) / 1000
}

function smooth(share: number): number {
  const clamped = Math.max(0, Math.min(1, share))
  return clamped * clamped * (3 - 2 * clamped)
}

function tracePath(context: CanvasRenderingContext2D, points: Point3[]) {
  context.beginPath()
  points.forEach((point, index) => {
    const [x, y] = project(point)
    if (index === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  })
}

/** Ceiling lamps switch on from the far end and spill light on the floor and the rack edges beside them. */
function drawLamps(context: CanvasRenderingContext2D, lamps: Point3[][], time: number) {
  for (const lamp of lamps) {
    const near = lamp[0][2], far = lamp[2][2]
    const light = 0.75 * smooth((time - lightArrival(near - 0.3)) / 0.7)
    if (light === 0) continue
    context.globalAlpha = light
    tracePath(context, lamp)
    context.fill()
    // Overlapping wider panels fade the reflection out towards the racks.
    context.globalAlpha = light * 0.0385
    for (let spread = 1; spread < 4.4; spread += 0.34) {
      tracePath(context, lamp.map(([x, , z]) => [x * spread, 0, z]))
      context.fill()
    }
    context.globalAlpha = light * 0.28 * hazeAt((near + far) / 2)
    context.lineWidth = 1.5
    for (const wall of [-9, 9]) {
      tracePath(context, [[wall, RACK_HEIGHT, near], [wall, RACK_HEIGHT, far]])
      context.stroke()
    }
  }
}

/** A short line lights up under each port, left to right, then most of them dim. */
function drawPortLights(context: CanvasRenderingContext2D, rows: PortRow[], time: number) {
  for (const { z, lag, lights } of rows) {
    // The nearest racks are the largest, so they stay the quietest.
    const depth = hazeAt(z) * Math.min(1, Math.max(0.3, (z - 4) / 13))
    context.lineWidth = Math.max(0.9, 18 / z)
    for (const { from, to, order, bright } of lights) {
      const age = time - lightArrival(z) - lag * 1.3 - order * 0.09
      const strength = smooth(age / 0.35) * ((bright ? 0.5 : 0.12) + 0.35 * (1 - smooth((age - 0.5) / 1.4)))
      if (strength === 0) continue
      context.globalAlpha = strength * depth
      tracePath(context, [from, to])
      context.stroke()
    }
  }
}

/**
 * Plays the start-up once and then leaves the last frame, redrawn only on resize.
 * Reduced motion, also when switched on midway, goes straight to that frame.
 */
export function animateRoom(canvas: HTMLCanvasElement, room: ServerRoom): () => void {
  const context = canvas.getContext('2d')
  if (!context) return () => undefined
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  const draw = (now: number) => {
    const time = reducedMotion.matches ? SETTLED : Math.min(SETTLED, secondsSinceStart(now))
    if (time < SETTLED) frame = requestAnimationFrame(draw)
    const density = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.round(canvas.clientWidth * density)
    const height = Math.round(canvas.clientHeight * density)
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
    // Same fit as the drawing's `xMidYMid slice`.
    const scale = Math.max(width / VIEW.width, height / VIEW.height)
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    context.setTransform(scale, 0, 0, scale, (width - VIEW.width * scale) / 2, (height - VIEW.height * scale) / 2)
    const style = getComputedStyle(canvas)
    context.strokeStyle = style.color
    context.fillStyle = style.getPropertyValue('--cv-auth-scene-lamp')
    drawLamps(context, room.lamps, time)
    drawPortLights(context, room.portRows, time)
  }
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
  schedule()
  const resize = new ResizeObserver(schedule)
  resize.observe(canvas)
  reducedMotion.addEventListener('change', schedule)
  return () => {
    cancelAnimationFrame(frame)
    resize.disconnect()
    reducedMotion.removeEventListener('change', schedule)
  }
}
