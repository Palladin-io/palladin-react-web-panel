import { useEffect, useRef, useState } from 'react'
import { useThemeStore } from '../stores/theme-store'
import { animateRoom, secondsSinceStart } from './auth-server-room-animation'
import { VIEW, drawServerRoom, lightArrival, type ServerRoom } from './auth-server-room-drawing'

let cachedRoom: ServerRoom | undefined

/** Decorative server room behind an auth card; its lights come on once, then it stays still. */
export function AuthServerRoom() {
  const [room] = useState(() => (cachedRoom ??= drawServerRoom()))
  // A step opened during the start-up continues it instead of starting over.
  const [elapsed] = useState(() => secondsSinceStart())
  const theme = useThemeStore((state) => state.theme)
  const canvas = useRef<HTMLCanvasElement>(null)
  // The canvas reads its colours while drawing, so a theme change needs a new frame.
  useEffect(() => (canvas.current ? animateRoom(canvas.current, room) : undefined), [room, theme])
  return (
    <div className="auth-server-room" aria-hidden="true">
      <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} preserveAspectRatio="xMidYMid slice"
        fill="none" stroke="currentColor" strokeLinejoin="round">
        {room.layers.map((layer, index) => (
          <g key={index} opacity={layer.haze}>
            <g style={{ animationDelay: `${lightArrival(layer.z) - elapsed}s` }}>
              <path d={layer.outline} strokeWidth="1.4" />
              <path d={layer.detail} strokeWidth="0.9" opacity="0.5" />
            </g>
          </g>
        ))}
      </svg>
      <canvas ref={canvas} />
    </div>
  )
}
