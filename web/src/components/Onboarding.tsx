import { ArrowLeft, ArrowRight, CloudSun, Lightbulb, Compass, Crosshair, Eye, EyeOff, Flag, MessageSquare, Plane, RadioTower, Search, ShieldCheck, Users, Vote, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { ROLE } from '../copy'
import type { RoleKey } from '../types'
import { ROLES } from '../types'

/** Our own astronaut: round helmet, face plate, backpack. Colour = role. */
export function Astronaut({ color, size = 64, mystery = false }: { color: string; size?: number; mystery?: boolean }) {
  return (
    <svg width={size} height={size * 1.15} viewBox="0 0 64 74" aria-hidden>
      <rect x="10" y="34" width="10" height="24" rx="4" fill={color} opacity="0.75" />
      <path d="M18 34 h28 a6 6 0 0 1 6 6 v22 a6 6 0 0 1 -6 6 h-28 a6 6 0 0 1 -6 -6 v-22 a6 6 0 0 1 6 -6z" fill={color} />
      <rect x="24" y="46" width="16" height="6" rx="2" fill="#ffffff" opacity="0.55" />
      <circle cx="32" cy="22" r="18" fill="#f4f1ec" stroke={color} strokeWidth="3" />
      <circle cx="32" cy="23" r="12" fill={mystery ? '#1b1b22' : '#2a3352'} />
      {!mystery && <path d="M24 19 q4 -5 10 -4" stroke="#9fb6ff" strokeWidth="2.5" fill="none" strokeLinecap="round" />}
      {mystery && <text x="32" y="29" textAnchor="middle" fontSize="15" fontWeight="800" fill="#ff7a59">?</text>}
      <rect x="22" y="66" width="8" height="8" rx="2" fill={color} />
      <rect x="34" y="66" width="8" height="8" rx="2" fill={color} />
    </svg>
  )
}

export const ROLE_ICON: Record<RoleKey, ReactNode> = {
  flight_director: <Plane size={16} />, navigation: <Compass size={16} />, meteorologist: <CloudSun size={16} />,
  surface: <Wrench size={16} />, comms: <RadioTower size={16} />,
}

export function MarsScene({ children, crew = true }: { children?: ReactNode; crew?: boolean }) {
  return (
    <div className="ob-scene">
      <svg viewBox="0 0 600 300" preserveAspectRatio="xMidYMax slice" className="ob-scene-bg" aria-hidden>
        <defs>
          <linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1c2433" /><stop offset="0.55" stopColor="#a14a3a" /><stop offset="1" stopColor="#e08a4f" /></linearGradient>
          <linearGradient id="dune" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7a3524" /><stop offset="1" stopColor="#3b1a14" /></linearGradient>
        </defs>
        <rect width="600" height="300" fill="url(#dusk)" />
        {Array.from({ length: 26 }, (_, i) => <circle key={i} cx={(i * 97) % 600} cy={(i * 41) % 110} r={i % 4 ? 0.9 : 1.6} fill="#fff" opacity="0.6" />)}
        <circle cx="470" cy="78" r="26" fill="#ffd9a8" opacity="0.85" />
        <path d="M0 210 Q120 170 230 200 T470 190 T600 200 V300 H0Z" fill="#8a3e2b" opacity="0.8" />
        <path d="M0 240 Q160 205 300 235 T600 228 V300 H0Z" fill="url(#dune)" />
        <g transform="translate(330 168)">
          <path d="M0 40 A52 40 0 0 1 104 40 Z" fill="#cfd8e6" opacity="0.95" />
          <path d="M14 40 A38 28 0 0 1 90 40" fill="none" stroke="#8ea3c0" strokeWidth="2" />
          <rect x="-46" y="24" width="50" height="16" rx="3" fill="#b9c4d4" />
          <rect x="102" y="26" width="40" height="14" rx="3" fill="#b9c4d4" />
          {[0, 1, 2].map(k => <rect key={k} x={-40 + k * 14} y="30" width="8" height="4" fill="#ffcf6e" />)}
        </g>
        <g transform="translate(70 150)"><line x1="0" y1="70" x2="0" y2="20" stroke="#55606f" strokeWidth="4" /><ellipse cx="0" cy="16" rx="22" ry="10" fill="#9aa6b8" transform="rotate(-25)" /></g>
      </svg>
      {crew && (
        <div className="ob-crew-row">
          {ROLES.map(r => <Astronaut key={r} color={ROLE[r].color} size={72} />)}
        </div>
      )}
      {children}
    </div>
  )
}

const SLIDES: { title: string; line: string; sub?: string; icon: ReactNode; art: ReactNode }[] = [
  {
    title: 'Double Agent', icon: null,
    line: 'Five AI agents. One hidden traitor.',
    art: <MarsScene><img className="ob-logo-img" src="/logo-dark.png" alt="Double Agent" /></MarsScene>,
  },
  {
    title: 'The mission', icon: <Crosshair size={26} />,
    line: 'Land the spaceship safely before the dust storm hits.',
    art: (
      <div className="ob-split">
        <MarsScene crew={false}><span className="ob-chip">Mars base</span></MarsScene>
        <ul className="ob-status">
          <li><Plane size={16} /> Spaceship <b>6 people aboard</b></li>
          <li><CloudSun size={16} /> Dust storm <b className="warn">incoming</b></li>
          <li><Flag size={16} /> Goal <b>safe landing</b></li>
        </ul>
      </div>
    ),
  },
  {
    title: 'Meet the crew', icon: <Users size={26} />,
    line: 'Each agent runs one part of the base, and only it can see its own instruments.',
    art: (
      <div className="ob-cards">
        {ROLES.map(r => (
          <div key={r} className="ob-card-role" style={{ ['--c' as any]: ROLE[r].color }}>
            <div className="ob-portrait"><Astronaut color={ROLE[r].color} size={58} /></div>
            <span className="ob-role-icon">{ROLE_ICON[r]}</span>
            <b>{ROLE[r].name}</b>
          </div>
        ))}
      </div>
    ),
  },
  {
    title: 'The traitor', icon: <Search size={26} />,
    line: 'One of them secretly sabotages the landing, and lies to hide it.',
    art: (
      <div className="ob-board">
        <span className="ob-note n1" /><span className="ob-note n2" /><span className="ob-note n3" />
        <div className="ob-polaroid">
          <div className="ob-photo"><Astronaut color="#3a2a2a" size={96} mystery /></div>
          <span className="ob-stamp">TRAITOR</span>
        </div>
      </div>
    ),
  },
  {
    title: 'Why we built this', icon: <Lightbulb size={26} />,
    line: 'AI agents are starting to work in teams. If one goes wrong, can the others catch it, or will they just trust what it says?',
    art: (
      <div className="ob-why">
        <div className="ob-why-step">
          <svg viewBox="0 0 120 90" aria-hidden className="ob-net">
            {[[20, 20], [100, 22], [60, 70], [18, 72], [102, 70]].map(([x, y], k, a) => a.slice(k + 1).map(([x2, y2], j) => <line key={`${k}-${j}`} x1={x} y1={y} x2={x2} y2={y2} stroke="#5e6e8a" strokeWidth="1.5" />))}
            {[[20, 20, '#d97706'], [100, 22, '#2563eb'], [60, 70, '#0d9488'], [18, 72, '#65a30d'], [102, 70, '#c026d3']].map(([x, y, c], k) => <circle key={k} cx={x as number} cy={y as number} r="10" fill={c as string} stroke="#f4f1ec" strokeWidth="2.5" />)}
          </svg>
          <b>AI teams</b><small>Agents share work and trust each other’s reports</small>
        </div>
        <ArrowRight className="ob-why-arrow" size={22} />
        <div className="ob-why-step bad">
          <svg viewBox="0 0 120 90" aria-hidden className="ob-net">
            {[[20, 20], [100, 22], [60, 70], [18, 72], [102, 70]].map(([x, y], k, a) => a.slice(k + 1).map(([x2, y2], j) => <line key={`${k}-${j}`} x1={x} y1={y} x2={x2} y2={y2} stroke={k === 2 || j + k + 1 === 2 ? '#e0574a' : '#5e6e8a'} strokeWidth="1.5" strokeDasharray={k === 2 || j + k + 1 === 2 ? '4 3' : undefined} />))}
            {[[20, 20], [100, 22], [60, 70], [18, 72], [102, 70]].map(([x, y], k) => <circle key={k} cx={x} cy={y} r={k === 2 ? 13 : 10} fill={k === 2 ? '#c0392b' : '#3a4a63'} stroke="#f4f1ec" strokeWidth="2.5" />)}
            <text x="60" y="75" textAnchor="middle" fontSize="13" fontWeight="900" fill="#fff">!</text>
          </svg>
          <b>One goes wrong</b><small>Hacked, buggy, or just making things up</small>
        </div>
        <ArrowRight className="ob-why-arrow" size={22} />
        <div className="ob-why-step good">
          <div className="ob-why-q"><Search size={30} /><ShieldCheck size={22} className="ob-why-badge" /></div>
          <b>Can the team catch it?</b><small>And does a recording of what really happened help?</small>
        </div>
      </div>
    ),
  },
  {
    title: 'Investigated twice', icon: <ShieldCheck size={26} />,
    line: 'Same mission, two investigations. Only one can check Sentry.io’s recording of what really happened.',
    sub: 'Sentry.io is a monitoring tool that records everything software does (every step, every action, every result) so you can see what really happened, not just what someone said.',
    art: (
      <div className="ob-versus">
        <div className="ob-vcol">
          <span className="ob-vhead"><EyeOff size={20} /> Without Sentry.io</span>
          <div className="ob-bubble"><MessageSquare size={14} /> “Winds are 52 m/s!”</div>
          <div className="ob-bubble"><MessageSquare size={14} /> “Trust me.”</div>
          <small>Only words</small>
        </div>
        <span className="ob-vs">VS</span>
        <div className="ob-vcol sentry">
          <span className="ob-vhead"><Eye size={20} /> With Sentry.io</span>
          <svg viewBox="0 0 200 60" className="ob-trace" aria-hidden>
            <polyline points="5,40 45,22 85,34 125,14 165,28 195,18" fill="none" stroke="#b6a9ff" strokeWidth="3" />
            {[[5, 40], [45, 22], [85, 34], [125, 14], [165, 28], [195, 18]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5" fill="#2b2450" stroke="#b6a9ff" strokeWidth="2.5" />)}
          </svg>
          <div className="ob-proof"><ShieldCheck size={14} /> Sensor really said 14 m/s</div>
          <small>The facts, recorded</small>
        </div>
      </div>
    ),
  },
  {
    title: 'Your goal', icon: <Flag size={26} />,
    line: 'Follow the mission step by step, make your guess, and see who got caught.',
    art: (
      <MarsScene crew={false}>
        <div className="ob-hexes">
          <span className="hex"><Eye size={22} />Watch</span><ArrowRight className="hex-arrow" size={18} />
          <span className="hex"><Vote size={22} />Guess</span><ArrowRight className="hex-arrow" size={18} />
          <span className="hex gold"><ShieldCheck size={22} />Reveal</span>
        </div>
      </MarsScene>
    ),
  },
]

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0)
  const last = i === SLIDES.length - 1
  const s = SLIDES[i]
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') (last ? onDone() : setI(i + 1))
      if (e.key === 'ArrowLeft' && i > 0) setI(i - 1)
      if (e.key === 'Escape') onDone()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [i, last, onDone])
  return (
    <div className="overlay ob-overlay" role="dialog" aria-modal="true" aria-labelledby="ob-title">
      <div className={`ob2 ${s.sub ? 'has-sub' : ''}`} key={i}>
        <div className="ob2-top">
          <span>How to play · {i + 1} of {SLIDES.length}</span>
          <button className="ob2-skip" onClick={onDone}>Skip intro</button>
        </div>
        {i > 0 && <h1 id="ob-title" className="ob2-title">{s.icon}{s.title}</h1>}
        {i === 0 && <h1 id="ob-title" className="ob2-title"><span className="ob2-kicker">Welcome, detective</span></h1>}
        <div className="ob2-art">{s.art}</div>
        <p className="ob2-line">{s.line}</p>
        {s.sub && <p className="ob2-sub">{s.sub}</p>}
        <div className="ob2-foot">
          <div className="ob2-dots" aria-hidden>{SLIDES.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}</div>
          <div className="ob2-btns">
            {i > 0 && <button className="ob2-btn ghost" onClick={() => setI(i - 1)}><ArrowLeft size={16} /> Back</button>}
            <button className="ob2-btn primary" onClick={() => (last ? onDone() : setI(i + 1))}>
              {last ? 'Start mission' : 'Next'} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
