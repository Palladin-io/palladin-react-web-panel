import {
  CAMERA_HEIGHT, FOCAL, VIEW, hazeAt, project, seeded,
  type Point3, type RackScreen, type Trail,
} from './auth-server-room-drawing'

const ROWS_PER_SECOND = 1.8
const BYTES_PER_ROW = 5
const ROW_HEIGHT = 0.4
const SCREEN_MARGIN = 0.16
const GLYPH_SIZE = 0.28
const PULSE_LENGTH = 5
const PULSE_STEPS = 16

const random = seeded(5)
const PULSES = Array.from({ length: 10 }, () => ({ speed: 5 * (0.7 + random() * 0.7), gap: 0.5 + random() * 1.6, offset: random() * 1000 }))

function hexByte(row: number, column: number, seed: number): string {
  let value = Math.imul(row + 1, 374761393) ^ Math.imul(column + 1, 668265263) ^ Math.imul(seed + 1, 2246822519)
  value = Math.imul(value ^ (value >>> 13), 1274126177)
  return ((value ^ (value >>> 16)) & 255).toString(16).padStart(2, '0')
}

interface Room { lights: Point3[]; trails: Trail[]; screens: RackScreen[] }

/** One frame in `VIEW` coordinates. Every value is generated here; nothing comes from the app. */
export function drawRoomActivity(context: CanvasRenderingContext2D, room: Room, time: number) {
  room.trails.forEach((trail, index) => drawPulse(context, trail, PULSES[index], time))
  room.lights.forEach((light, index) => {
    const glow = Math.sin(time * 0.9 + index * 2.4)
    if (glow <= 0) return
    const [x, y] = project(light)
    context.globalAlpha = hazeAt(light[2]) * 0.3 * glow
    context.beginPath()
    context.arc(x, y, Math.max(0.7, (FOCAL * 0.022) / light[2]), 0, Math.PI * 2)
    context.fill()
  })
  context.font = '400 20px ui-monospace, Menlo, monospace'
  context.textAlign = 'left'
  context.textBaseline = 'middle'
  for (const screen of room.screens) drawCiphertext(context, screen, time)
  context.globalAlpha = 1
}

function drawPulse(context: CanvasRenderingContext2D, [start, end]: Trail, { speed, gap, offset }: typeof PULSES[number], time: number) {
  const length = Math.abs(end[2] - start[2])
  const head = (time * speed + offset) % (length * (1 + gap))
  const at = (distance: number): Point3 => [start[0], start[1], start[2] + ((end[2] - start[2]) * distance) / length]
  context.lineWidth = 2
  for (let step = 0; step < PULSE_STEPS; step += 1) {
    const from = head - PULSE_LENGTH * (1 - step / PULSE_STEPS)
    const to = from + PULSE_LENGTH / PULSE_STEPS
    if (from < 0 || to > length) continue
    context.globalAlpha = ((step + 1) / PULSE_STEPS) ** 1.6 * Math.max(0.35, hazeAt(at(from)[2]))
    context.beginPath()
    context.moveTo(...project(at(from)))
    context.lineTo(...project(at(to)))
    context.stroke()
  }
}

/** Rows scroll up as the last one is typed character by character. */
function drawCiphertext(context: CanvasRenderingContext2D, { x, bottom, top, near, far, seed }: RackScreen, time: number) {
  // Text reads left to right on both walls: into the distance on the left one, towards the viewer on the right one.
  const direction = x < 0 ? 1 : -1
  const byteWidth = (far - near - 2 * SCREEN_MARGIN) / BYTES_PER_ROW
  const rows = Math.floor((top - bottom - 0.3) / ROW_HEIGHT)
  const written = time * ROWS_PER_SECOND + seed * 1.37
  const lastRow = Math.floor(written)
  const haze = hazeAt(near)
  for (let row = 0; row < rows; row += 1) {
    const age = rows - 1 - row
    const typed = age === 0 ? Math.floor((written - lastRow) * (BYTES_PER_ROW * 2 + 1)) : BYTES_PER_ROW * 2
    const y = top - 0.34 - row * ROW_HEIGHT
    context.globalAlpha = (0.85 - 0.6 * (age / rows)) * haze
    for (let column = 0; column * 2 < typed; column += 1) {
      const offset = SCREEN_MARGIN + (column + 0.1) * byteWidth
      const z = direction > 0 ? near + offset : far - offset
      const [screenX, screenY] = project([x, y, z])
      context.save()
      // The wall's perspective, as one local affine step per byte.
      context.transform((-direction * FOCAL * x) / z ** 2, (-direction * FOCAL * (CAMERA_HEIGHT - y)) / z ** 2, 0, FOCAL / z, screenX, screenY)
      context.scale(GLYPH_SIZE / 20, GLYPH_SIZE / 20)
      context.fillText(hexByte(lastRow - age, column, seed).slice(0, typed - column * 2), 0, 0)
      context.restore()
    }
  }
}

/** Runs the animation until the returned cleanup; reduced motion, also when switched on later, gets one still frame, redrawn on resize. */
export function animateRoom(canvas: HTMLCanvasElement, room: Room): () => void {
  const context = canvas.getContext('2d')
  if (!context) return () => undefined
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  const draw = (now: number) => {
    const still = reducedMotion.matches
    if (!still) frame = requestAnimationFrame(draw)
    const density = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.round(canvas.clientWidth * density)
    const height = Math.round(canvas.clientHeight * density)
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
    // Same fit as the drawing's `xMidYMid slice`.
    const scale = Math.max(width / VIEW.width, height / VIEW.height)
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    context.setTransform(scale, 0, 0, scale, (width - VIEW.width * scale) / 2, (height - VIEW.height * scale) / 2)
    const { color } = getComputedStyle(canvas)
    context.strokeStyle = color
    context.fillStyle = color
    drawRoomActivity(context, still ? { ...room, trails: [] } : room, still ? 12 : now / 1000)
  }
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
  schedule()
  window.addEventListener('resize', schedule)
  reducedMotion.addEventListener('change', schedule)
  return () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', schedule)
    reducedMotion.removeEventListener('change', schedule)
  }
}
