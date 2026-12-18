import { useEffect, useRef, useState } from 'react'
import { animateRoom } from './auth-server-room-animation'
import { VIEW, drawServerRoom } from './auth-server-room-drawing'

let cachedRoom: ReturnType<typeof drawServerRoom> | undefined

/** Decorative server room behind an auth card; the canvas gradient and grain show through its lines. */
export function AuthServerRoom() {
  const [room] = useState(() => (cachedRoom ??= drawServerRoom()))
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => (canvas.current ? animateRoom(canvas.current, room) : undefined), [room])
  return (
    <div className="auth-server-room" aria-hidden="true">
      <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} preserveAspectRatio="xMidYMid slice"
        fill="none" stroke="currentColor" strokeLinejoin="round">
        {room.layers.map((layer, index) => (
          <g key={index} opacity={layer.haze}>
            <path d={layer.outline} strokeWidth="1.4" />
            <path d={layer.detail} strokeWidth="0.9" opacity="0.5" />
          </g>
        ))}
      </svg>
      <canvas ref={canvas} />
    </div>
  )
}
