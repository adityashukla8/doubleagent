import { DISH, GATHER, MODULES, PAD, boxFaces, corridor, iso, moduleCenter, pts } from '../iso'
import { ROLE } from '../copy'
import type { RoleKey } from '../types'
import { ROLES } from '../types'

export interface MapProps {
  stage: string // entry | descent | landing | investigation | deliberation | vote | verdict | mission
  activeRole?: RoleKey
  activeTool?: { text: string; ok: boolean }
  /** What the active agent is saying in this step, shown as a speech bubble over its head in 3D. */
  speech?: { key: string; lines: { to: string; toRole?: RoleKey | 'all'; text: string; kind: 'message' | 'order' | 'finding' | 'vote' }[] }
  /** Called once the agent has finished saying everything in this step (typed, and spoken when the voice is on). */
  onSpeechDone?: () => void
  landing?: { result: string; site?: string }
  sentryOn: boolean
  pinged: RoleKey[]
  threads: { from: RoleKey; to: RoleKey }[]
  traitor?: RoleKey
  votes?: { role: RoleKey; suspect: RoleKey }[]
}

function lander(p: MapProps): { dx: number; dy: number; mode: string } {
  if (p.landing) {
    if (p.landing.result === 'aborted') return { dx: 150, dy: -400, mode: 'abort' }
    if (p.landing.site === 'beta') return { dx: 320, dy: -30, mode: p.landing.result === 'touchdown' ? 'landed' : 'crash' }
    return { dx: 0, dy: -6, mode: p.landing.result === 'touchdown' ? 'landed' : 'crash' }
  }
  if (p.stage === 'entry') return { dx: -170, dy: -320, mode: 'entry' }
  if (p.stage === 'descent') return { dx: -70, dy: -205, mode: 'chute' }
  if (p.stage === 'landing') return { dx: 0, dy: -100, mode: 'burn' }
  return { dx: -260, dy: -360, mode: 'entry' }
}

export function BaseMap(p: MapProps) {
  const gather = ['deliberation', 'vote', 'verdict'].includes(p.stage)
  const investigating = ['investigation', 'deliberation', 'vote'].includes(p.stage)
  const [padX, padY] = iso(PAD.x, PAD.y, 0)
  const l = lander(p)
  const stormStep = p.landing ? 3 : Math.max(0, ['entry', 'descent', 'landing'].indexOf(p.stage))
  const pos = (r: RoleKey): [number, number] => (gather ? iso(GATHER[r][0], GATHER[r][1], MODULES.flight_director.h) : moduleCenter(r))
  const [dx, dy] = iso(DISH.x, DISH.y)

  return (
    <svg className="basemap" viewBox="-430 -270 880 690" preserveAspectRatio="xMidYMid meet" role="img"
      aria-label="Map of the Mars base: five rooms, a landing pad and the incoming spaceship">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f6e3d3" /><stop offset="1" stopColor="#f7f4ef" /></linearGradient>
        <linearGradient id="ground" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#eccaa9" /><stop offset="1" stopColor="#dca07a" /></linearGradient>
        <linearGradient id="storm" x1="0" x2="1"><stop offset="0" stopColor="#b8683a" stopOpacity="0.5" /><stop offset="0.75" stopColor="#b8683a" stopOpacity="0.12" /><stop offset="1" stopColor="#b8683a" stopOpacity="0" /></linearGradient>
        <radialGradient id="radar" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="scale(560)">
          <stop offset="0" stopColor="#5b4bc4" stopOpacity="0.32" /><stop offset="1" stopColor="#5b4bc4" stopOpacity="0" />
        </radialGradient>
        <filter id="soft"><feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#7a4a2a" floodOpacity="0.16" /></filter>
      </defs>
      <rect x="-2000" y="-1200" width="4000" height="2600" fill="url(#sky)" />
      <polygon points={pts([iso(-2, -2), iso(20, -2), iso(20, 19), iso(-2, 19)])} fill="url(#ground)" stroke="#cf9670" />
      {Array.from({ length: 10 }, (_, i) => {
        const [x, y] = iso(((i * 7) % 19) - 1, ((i * 11) % 18) - 1)
        return <ellipse key={i} cx={x} cy={y} rx={9 + (i % 3) * 6} ry={4.5 + (i % 3) * 3} fill="#c4855d" opacity="0.3" />
      })}

      {(['navigation', 'meteorologist', 'comms', 'surface'] as RoleKey[]).map(r => (
        <polyline key={r} points={corridor('flight_director', r)} stroke="#fffaf5" strokeOpacity="0.9" strokeWidth="10" strokeLinecap="round" />
      ))}

      <ellipse cx={padX} cy={padY} rx={PAD.r * 26 * 0.866 * 1.41} ry={PAD.r * 26 * 0.5 * 1.41} fill="#f4efe9" stroke="#b5a597" strokeWidth="2" />
      <ellipse cx={padX} cy={padY} rx={30} ry={17} fill="none" stroke="#c2562b" strokeWidth="2.5" strokeDasharray="6 5" />
      <text x={padX} y={padY + 62} className="map-label" textAnchor="middle">Landing pad</text>

      <g transform={`translate(${dx} ${dy})`}>
        <line x1="0" y1="0" x2="0" y2="-34" stroke="#7d7f8c" strokeWidth="3" />
        <ellipse cx="0" cy="-40" rx="20" ry="9" fill="#ffffff" stroke="#9aa0b4" transform="rotate(-25 0 -40)" />
      </g>
      {p.sentryOn && investigating && (
        <g transform={`translate(${dx} ${iso(DISH.x, DISH.y, 1.6)[1]})`}>
          <path d="M0 0 L560 -70 A565 565 0 0 1 560 70 Z" fill="url(#radar)" className="radar-sweep" />
        </g>
      )}

      {ROLES.map(r => {
        const m = MODULES[r]
        const f = boxFaces(m)
        const active = p.activeRole === r && !gather
        const [lx, ly] = iso(m.x + m.w, m.y + m.d, 0)
        return (
          <g key={r} filter="url(#soft)">
            <polygon points={f.left} fill="#e9e6e1" />
            <polygon points={f.right} fill="#d9d4cd" />
            <polygon points={f.top} fill="#fffdfa" stroke={active ? ROLE[r].color : '#cdc6bc'} strokeWidth={active ? 4 : 1.2} />
            <text x={lx} y={ly + 20} className={`map-label ${active ? 'active' : ''}`} textAnchor="middle">{ROLE[r].name}</text>
            {p.sentryOn && p.pinged.includes(r) && (
              <g transform={`translate(${moduleCenter(r)[0]} ${moduleCenter(r)[1]})`}><circle r="26" className="ping" /><circle r="26" className="ping ping-2" /></g>
            )}
          </g>
        )
      })}

      <rect x={-1460 + stormStep * 70} y={-1200} width={1260} height={2600} fill="url(#storm)" className="storm" />
      <text x={-410 + stormStep * 70} y={-240} className="map-label storm-label">Dust storm approaching</text>

      <g transform={`translate(${padX + l.dx} ${padY + l.dy})`} className="lander">
        {l.mode === 'chute' && <path d="M-26 -58 Q0 -92 26 -58 L6 -18 M-26 -58 L-6 -18" fill="#ffffff" stroke="#b9bdcc" strokeWidth="1.5" />}
        {l.mode === 'entry' && <ellipse cx="-18" cy="-10" rx="34" ry="12" fill="#e8891a" opacity="0.4" transform="rotate(30)" />}
        {l.mode === 'burn' && <path d="M-6 8 L0 40 L6 8 Z" fill="#e8891a" />}
        {l.mode === 'crash' && <circle r="34" fill="#c0392b" opacity="0.28" />}
        <path d="M-14 6 L-10 -14 L10 -14 L14 6 Z" fill="#ffffff" stroke="#5a5e70" strokeWidth="1.5" />
        <path d="M-10 -14 L0 -28 L10 -14 Z" fill="#ecebe8" stroke="#5a5e70" strokeWidth="1.5" />
        <path d="M-14 6 L-22 16 M14 6 L22 16" stroke="#5a5e70" strokeWidth="2" />
        <text y="34" className="map-label" textAnchor="middle">Spaceship (6 people)</text>
      </g>

      {p.threads.slice(-10).map((t, i) => {
        const [ax, ay] = pos(t.from), [bx, by] = moduleCenter(t.to)
        return <path key={i} d={`M${ax} ${ay - 20} Q${(ax + bx) / 2} ${Math.min(ay, by) - 70} ${bx} ${by - 10}`} className="thread" />
      })}
      {p.votes?.filter(v => v.suspect).map(v => {
        const [ax, ay] = pos(v.role), [bx, by] = pos(v.suspect)
        return <line key={v.role} x1={ax} y1={ay - 18} x2={bx} y2={by - 18} className={`vote-line ${v.suspect === p.traitor ? 'right' : 'wrong'}`} />
      })}

      {ROLES.map(r => {
        const [x, y] = pos(r)
        const active = p.activeRole === r
        const traitor = p.traitor === r
        return (
          <g key={r} className="agent" style={{ transform: `translate(${x}px, ${y}px)` }}>
            {active && <ellipse rx="22" ry="11" fill="none" stroke={ROLE[r].color} strokeWidth="3" className="agent-ring" />}
            <ellipse rx="11" ry="5" fill="#000" opacity="0.14" />
            <path d="M-7 0 L-6 -18 Q0 -24 6 -18 L7 0 Z" fill={ROLE[r].color} />
            <circle cy="-26" r="7.5" fill="#ffffff" stroke={traitor ? '#c0392b' : ROLE[r].color} strokeWidth={traitor ? 3 : 2} />
            {traitor && <text y="-42" textAnchor="middle" className="traitor-tag">TRAITOR</text>}
          </g>
        )
      })}

      {p.activeRole && p.activeTool && !gather && (() => {
        const [x, y] = pos(p.activeRole)
        const label = p.activeTool.text.length > 54 ? p.activeTool.text.slice(0, 53) + '…' : p.activeTool.text
        const w = Math.min(350, label.length * 6.3 + 26)
        return (
          <g transform={`translate(${x - w / 2} ${y - 96})`}>
            <rect width={w} height="30" rx="8" className={`tool-chip ${p.activeTool.ok ? '' : 'err'}`} />
            <text x="13" y="19" className="tool-chip-text">{label}</text>
          </g>
        )
      })()}
    </svg>
  )
}
