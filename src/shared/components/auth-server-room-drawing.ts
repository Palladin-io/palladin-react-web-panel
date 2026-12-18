export type Point = [number, number]
export type Point3 = [number, number, number]

export const VIEW = { width: 1600, height: 1000 }
export const FOCAL = 900
export const CAMERA_HEIGHT = 8

/** A screen mounted in a rack; `x` is the wall it lies on. */
export interface RackScreen { x: number; bottom: number; top: number; near: number; far: number; seed: number }
/** An edge a light pulse runs along, from its start to its end. */
export type Trail = [Point3, Point3]

const AISLE = 9
const RACK_HEIGHT = 16
const RACK_WIDTH = 3.4
const CEILING = 19.5
const TRAY = 5.2
const NEAR = 6.5
const END = 150

/** Screen height above the floor by side and rack, counted from the viewer; the nearest racks stay plain. */
const SCREENS: Record<string, number> = {
  '-1:2': 9.8, '-1:3': 3.2, '-1:4': 10.6, '-1:5': 2, '-1:6': 11.2, '-1:7': 1, '-1:8': 11.4,
  '1:2': 3, '1:3': 10.2, '1:4': 2.4, '1:5': 11, '1:6': 1.2, '1:7': 11.4, '1:8': 1,
}
const SCREEN_HEIGHT = 4

/** One-point perspective with the vanishing point in the middle of the view. */
export const project = ([x, y, z]: Point3): Point =>
  [VIEW.width / 2 + (FOCAL * x) / z, VIEW.height / 2 + (FOCAL * (CAMERA_HEIGHT - y)) / z]

/** Air between the viewer and the far end: lines pale with distance. */
export const hazeAt = (z: number) => Math.max(0.1, Math.min(1, 1.12 * Math.exp(-z / 42)))

/** Deterministic, so the room never changes between renders or steps. */
export function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

const toPath = (points: Point3[], close = true) =>
  `M${points.map((point) => project(point).map((value) => value.toFixed(1)).join(' ')).join('L')}${close ? 'Z' : ''}`

/** A cold aisle: racks on both sides, cable trays above, raised floor tiles below. */
export function drawServerRoom() {
  const layers: { outline: string; detail: string; haze: number }[] = []
  const lights: Point3[] = []
  const screens: RackScreen[] = []
  for (const side of [-1, 1]) {
    const random = seeded(side === -1 ? 7 : 43)
    const x = side * AISLE
    for (let rack = 0; NEAR + rack * RACK_WIDTH < END; rack += 1) {
      const near = NEAR + rack * RACK_WIDTH + 0.08
      const far = near + RACK_WIDTH - 0.16
      const left = near + 0.28
      const right = far - 0.28
      const at = (share: number) => left + (right - left) * share
      const face = (y1: number, y2: number, z1: number, z2: number) => toPath([[x, y1, z1], [x, y2, z1], [x, y2, z2], [x, y1, z2]])
      const detail: string[] = []
      const visibleWidth = FOCAL * AISLE * (1 / near - 1 / far)
      const screen = SCREENS[`${side}:${rack}`]
      if (screen !== undefined) {
        const top = screen + SCREEN_HEIGHT
        detail.push(face(screen, top, left, right), face(screen + 0.14, top - 0.14, left + 0.12, right - 0.12))
        screens.push({ x, bottom: screen + 0.14, top: top - 0.14, near: left + 0.12, far: right - 0.12, seed: rack * 7 + side * 3 + 20 })
      }
      for (let y = 0.8; visibleWidth > 14 && y < RACK_HEIGHT - 1;) {
        if (screen !== undefined && y + 1 > screen && y < screen + SCREEN_HEIGHT) {
          if (screen - y > 0.4) detail.push(face(y, screen - 0.14, left, right))
          y = screen + SCREEN_HEIGHT + 0.14
          continue
        }
        const kind = random()
        const height = kind > 0.72 && !(screen !== undefined && y < screen && y + 2 > screen) ? 2 : 1
        const top = Math.min(y + height - 0.14, RACK_HEIGHT - 0.6)
        detail.push(face(y, top, left, right))
        if (visibleWidth > 40) {
          if (height === 2) for (let bay = 0; bay < 6; bay += 1) detail.push(face(y + 0.25, top - 0.25, at(0.08 + bay * 0.12), at(0.17 + bay * 0.12)))
          else if (kind > 0.4) for (let port = 0; port < 8; port += 1) detail.push(face(y + 0.28, top - 0.28, at(0.08 + port * 0.085), at(0.135 + port * 0.085)))
          else if (kind > 0.14) for (const line of [0.3, 0.55]) detail.push(toPath([[x, y + line, at(0.08)], [x, y + line, at(0.7)]], false))
        }
        lights.push([x, (y + top) / 2, at(0.9)])
        y += height
      }
      layers.push({ outline: face(0, RACK_HEIGHT, near, far), detail: detail.join(''), haze: hazeAt(near) })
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
    const lamp = Math.round(z / 3) % 2 === 0
      ? toPath([[-1.3, CEILING, z + 0.3], [1.3, CEILING, z + 0.3], [1.3, CEILING, next - 0.3], [-1.3, CEILING, next - 0.3]]) : ''
    layers.push({ outline: lamp, detail: lines.join(''), haze: hazeAt(z) * 0.85 })
  }
  const run = (x: number, y: number, away: boolean): Trail => away ? [[x, y, NEAR], [x, y, END]] : [[x, y, END], [x, y, NEAR]]
  const trails = [-1, 1].flatMap((side) => [
    run(side * AISLE, RACK_HEIGHT, side > 0), run(side * AISLE, 0, side < 0),
    run(side * (TRAY - 0.9), trayHeight, side > 0), run(side * (TRAY + 0.9), trayHeight, side < 0), run(side * 3, 0, side > 0),
  ])
  return { layers, lights, trails, screens }
}
