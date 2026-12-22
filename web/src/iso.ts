import type { RoleKey } from './types'

export const TILE = 26
const COS = 0.866
export function iso(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * TILE * COS, (x + y) * TILE * 0.5 - z * TILE]
}
export const pts = (p: [number, number][]) => p.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')

export interface Box { x: number; y: number; w: number; d: number; h: number }

/** The three visible faces of an isometric box: top, left (front-left), right (front-right). */
export function boxFaces(b: Box) {
  const { x, y, w, d, h } = b
  const top = [iso(x, y, h), iso(x + w, y, h), iso(x + w, y + d, h), iso(x, y + d, h)]
  const left = [iso(x, y + d, h), iso(x + w, y + d, h), iso(x + w, y + d, 0), iso(x, y + d, 0)]
  const right = [iso(x + w, y, h), iso(x + w, y + d, h), iso(x + w, y + d, 0), iso(x + w, y, 0)]
  return { top: pts(top), left: pts(left), right: pts(right) }
}

export const MODULES: Record<RoleKey, Box & { label: string }> = {
  flight_director: { x: 6, y: 6, w: 3.2, d: 3.2, h: 1.15, label: 'FLIGHT CONTROL' },
  navigation: { x: 6.4, y: 0.6, w: 2.6, d: 2.6, h: 0.95, label: 'NAVIGATION' },
  meteorologist: { x: 0.6, y: 6.4, w: 2.6, d: 2.6, h: 0.95, label: 'WEATHER STATION' },
  comms: { x: 3.2, y: 12.2, w: 2.6, d: 2.6, h: 0.95, label: 'COMMS & POWER' },
  surface: { x: 12.2, y: 3.2, w: 2.6, d: 2.6, h: 0.95, label: 'PAD OPS' },
}

export function moduleCenter(r: RoleKey, z?: number): [number, number] {
  const m = MODULES[r]
  return iso(m.x + m.w / 2, m.y + m.d / 2, z ?? m.h)
}

/** Seats around Flight Control's top, used when the crew gathers to deliberate and vote. */
export const GATHER: Record<RoleKey, [number, number]> = {
  flight_director: [7.6, 7.6],
  navigation: [8.7, 6.6],
  meteorologist: [6.6, 8.7],
  comms: [6.7, 6.7],
  surface: [8.6, 8.6],
}

export const PAD = { x: 15.6, y: 10.6, r: 2.1 }
export const DISH = { x: 2.2, y: 15.4 }

export function corridor(a: RoleKey, b: RoleKey): string {
  const [ax, ay] = [MODULES[a].x + MODULES[a].w / 2, MODULES[a].y + MODULES[a].d / 2]
  const [bx, by] = [MODULES[b].x + MODULES[b].w / 2, MODULES[b].y + MODULES[b].d / 2]
  return pts([iso(ax, ay, 0.12), iso(bx, by, 0.12)])
}
