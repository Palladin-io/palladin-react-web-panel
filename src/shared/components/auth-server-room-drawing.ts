export type Point = [number, number]
export type Point3 = [number, number, number]

export const VIEW = { width: 1600, height: 1000 }
const FOCAL = 900
const CAMERA_HEIGHT = 8

const AISLE = 9
export const RACK_HEIGHT = 16
const RACK_WIDTH = 3.4
const CEILING = 19.5
const TRAY = 5.2
const NEAR = 6.5
const END = 150
const LAMP_SPACING = 6
const LAMP_COUNT = 16
const PORTS = 8

/** The line under one port; `order` counts from the left as the viewer reads the wall. */
export interface PortLight { from: Point3; to: Point3; order: number; bright: boolean }
export interface PortRow { z: number; lag: number; lights: PortLight[] }

/** One-point perspective with the vanishing point in the middle of the view. */
export const project = ([x, y, z]: Point3): Point =>
  [VIEW.width / 2 + (FOCAL * x) / z, VIEW.height / 2 + (FOCAL * (CAMERA_HEIGHT - y)) / z]

/** Air between the viewer and the far end: lines pale with distance. */
export const hazeAt = (z: number) => Math.max(0.1, Math.min(1, 1.12 * Math.exp(-z / 42)))

/** Second at which the light, switched on from the far end, reaches depth `z`. */
export const lightArrival = (z: number) => 0.5 + Math.max(0, LAMP_COUNT - 1 - (z - NEAR) / LAMP_SPACING) * 0.16

/** Deterministic, so the room never changes between renders or steps. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

const toPath = (points: Point3[], close = true) =>
  `M${points.map((point) => project(point).map((value) => value.toFixed(1)).join(' ')).join('L')}${close ? 'Z' : ''}`

/** A cold aisle: racks on both sides, lamps and cable trays above, raised floor tiles below. */
export function drawServerRoom() {
  const layers: { outline: string; detail: string; haze: number; z: number }[] = []
  const portRows: PortRow[] = []
  const lamps: Point3[][] = []
  for (const side of [-1, 1]) {
    const random = seeded(side === -1 ? 7 : 43)
    const x = side * AISLE
    for (let near = NEAR + 0.08; near < END; near += RACK_WIDTH) {
      const far = near + RACK_WIDTH - 0.16
      const left = near + 0.28
      const right = far - 0.28
      const at = (share: number) => left + (right - left) * share
      const face = (y1: number, y2: number, z1: number, z2: number) => toPath([[x, y1, z1], [x, y2, z1], [x, y2, z2], [x, y1, z2]])
      const detail: string[] = []
      const visibleWidth = FOCAL * AISLE * (1 / near - 1 / far)
      for (let y = 0.8; visibleWidth > 14 && y < RACK_HEIGHT - 1;) {
        const kind = random()
        const height = kind > 0.72 ? 2 : 1
        const top = Math.min(y + height - 0.14, RACK_HEIGHT - 0.6)
        const hasPorts = height === 1 && kind > 0.4
        detail.push(face(y, top, left, right))
        if (visibleWidth > 22) {
          if (height === 2) for (let bay = 0; bay < 6; bay += 1) detail.push(face(y + 0.25, top - 0.25, at(0.07 + bay * 0.147), at(0.195 + bay * 0.147)))
          else if (hasPorts) for (let port = 0; port < PORTS; port += 1) detail.push(face(y + 0.28, top - 0.28, at(0.07 + port * 0.11), at(0.16 + port * 0.11)))
          else if (kind > 0.14) for (const line of [0.3, 0.55]) detail.push(toPath([[x, y + line, at(0.07)], [x, y + line, at(0.93)]], false))
        }
        if (hasPorts) {
          const lag = ((kind * 97) % 1) * 0.9
          const pattern = Math.round(lag * 80)
          portRows.push({ z: near, lag, lights: Array.from({ length: PORTS }, (_, port) => ({
            from: [x, y + 0.16, at(0.07 + port * 0.11)],
            to: [x, y + 0.16, at(0.16 + port * 0.11)],
            order: side < 0 ? port : PORTS - 1 - port,
            bright: (port * 5 + pattern) % PORTS < 5,
          })) })
        }
        y += height
      }
      layers.push({ outline: face(0, RACK_HEIGHT, near, far), detail: detail.join(''), haze: hazeAt(near), z: near })
    }
  }
  const trayHeight = CEILING - 1.6
  for (let z = NEAR; z < END; z += 3) {
    const next = z + 3
    const lines = [-9, -6, -3, 0, 3, 6, 9].map((x) => toPath([[x, 0, z], [x, 0, next]], false))
    lines.push(toPath([[-AISLE, 0, z], [AISLE, 0, z]], false))
    for (const side of [-1, 1]) {
      const inner = side * (TRAY - 0.9), outer = side * (TRAY + 0.9)
      for (const x of [inner, outer]) lines.push(toPath([[x, trayHeight, z], [x, trayHeight, next]], false))
      for (let rung = z; rung < next; rung += 1) lines.push(toPath([[inner, trayHeight, rung], [outer, trayHeight, rung]], false))
    }
    const hasLamp = Math.round(z / 3) % 2 === 0
    const lamp: Point3[] = [[-1.3, CEILING, z + 0.3], [1.3, CEILING, z + 0.3], [1.3, CEILING, next - 0.3], [-1.3, CEILING, next - 0.3]]
    if (hasLamp && lamps.length < LAMP_COUNT) lamps.push(lamp)
    layers.push({ outline: hasLamp ? toPath(lamp) : '', detail: lines.join(''), haze: hazeAt(z) * 0.85, z })
  }
  return { layers, portRows, lamps }
}

export type ServerRoom = ReturnType<typeof drawServerRoom>
