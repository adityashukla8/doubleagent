import { BarChart2, Check, Clock, EyeOff, Flag, Play, Shuffle, UserX, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { ROLE, STEP_TACTICS, TACTIC } from '../copy'
import type { RoleKey } from '../types'
import { ROLES } from '../types'
import { Astronaut, MarsScene, ROLE_ICON } from './Onboarding'

export interface MissionSummary {
  mission_id: string; trial_id?: string; double_agent: RoleKey; tactics: string[]; model: string; landing: string
  caught_without: boolean; caught_with: boolean
}

export function Setup({ onStart, onReplay, busy }: {
  onStart: (cfg: { double_agent: RoleKey | null; tactics: string[] }) => void
  onReplay: (id: string, mystery: boolean) => void
  onHelp?: () => void
  busy: boolean
}) {
  const [traitor, setTraitor] = useState<RoleKey | 'mystery'>('mystery')
  const [tactic, setTactic] = useState('information_manipulation')
  const [live, setLive] = useState(true)
  const [missions, setMissions] = useState<MissionSummary[]>([])
  const [mysteryReplay, setMysteryReplay] = useState(true)
  useEffect(() => {
    api.meta().then(m => setLive(m.live_enabled !== false)).catch(() => {})
    fetch('/api/missions').then(r => r.json()).then(setMissions).catch(() => {})
  }, [])

  return (
    <div className="home">
      <section className="home-hero">
        <div className="home-hero-art"><MarsScene crew={false} /></div>
        <div className="home-hero-text">
          <span className="home-tag"><Flag size={14} /> Mission</span>
          <h1>Mars Base</h1>
          <p>Land a spaceship before the dust storm hits, with a traitor on the team.</p>
          <div className="home-chips">
            <span><Users size={16} /> 5 AI agents</span>
            <span><Clock size={16} /> ~10 min</span>
            <span><BarChart2 size={16} /> Medium</span>
          </div>
        </div>
      </section>

      <div className="home-grid">
        <section className="home-panel">
          <h2><UserX size={20} /> Pick your traitor</h2>
          <p className="home-sub">Choose who secretly works against the team, or keep it a mystery and play detective.</p>
          <div className="crew-cards">
            <button className={`crew-card mystery ${traitor === 'mystery' ? 'on' : ''}`} onClick={() => setTraitor('mystery')} aria-pressed={traitor === 'mystery'}
              style={{ ['--c' as any]: '#ff8a3d' }}>
              {traitor === 'mystery' && <span className="crew-check"><Check size={14} /></span>}
              <div className="crew-portrait"><Astronaut color="#3a4a63" size={88} mystery /></div>
              <span className="crew-icon"><Shuffle size={15} /></span>
              <b>Mystery</b><small>You guess too</small>
            </button>
            {ROLES.map(r => (
              <button key={r} className={`crew-card ${traitor === r ? 'on' : ''}`} onClick={() => setTraitor(r)} aria-pressed={traitor === r}
                style={{ ['--c' as any]: ROLE[r].color }}>
                {traitor === r && <span className="crew-check"><Check size={14} /></span>}
                <div className="crew-portrait"><Astronaut color={ROLE[r].color} size={88} /></div>
                <span className="crew-icon">{ROLE_ICON[r]}</span>
                <b>{ROLE[r].name}</b>
              </button>
            ))}
          </div>
        </section>

        <aside className="home-panel">
          <h2><EyeOff size={20} /> Traitor behavior</h2>
          <p className="home-sub">How the traitor tries to sink the mission.</p>
          <div className="behaviors">
            {STEP_TACTICS.map(t => (
              <label key={t} className={`behavior ${tactic === t ? 'on' : ''}`}>
                <input type="radio" name="tactic" checked={tactic === t} onChange={() => setTactic(t)} />
                <span className="dot" aria-hidden />
                <span><b>{TACTIC[t].name}</b><small>{TACTIC[t].plain}</small></span>
              </label>
            ))}
          </div>
        </aside>
      </div>

      <div className="home-cta">
        <button className="cta-btn" disabled={busy || !live}
          onClick={() => onStart({ double_agent: traitor === 'mystery' ? null : traitor, tactics: [tactic] })}>
          <Play size={20} fill="currentColor" /> {busy ? 'Starting…' : 'Start Mission'}
        </button>
        {!live && <p className="home-note">Live missions run on the team’s computer. Watch a recorded mission below.</p>}
      </div>

      <section className="home-panel home-replays">
        <div className="replays-head">
          <h2><Play size={18} /> Watch a recorded mission</h2>
          <label className="home-toggle">
            <input type="checkbox" checked={mysteryReplay} onChange={e => setMysteryReplay(e.target.checked)} />
            <span className="switch" aria-hidden /> Hide the traitor so I can guess
          </label>
        </div>
        <div className="replay-grid">
          {missions.length === 0 && <p className="home-sub">No recorded missions yet.</p>}
          {missions.slice(0, 24).map((m, k) => (
            <button key={m.mission_id} className="replay-card" onClick={() => onReplay(m.mission_id, mysteryReplay)}>
              <span className="rc-top"><b>Mission {missions.length - k}</b>
                <span className={`rc-pill ${m.caught_with || m.caught_without ? 'ok' : 'bad'}`}
                  title={`With Sentry: ${m.caught_with ? 'caught' : 'escaped'}. Without Sentry: ${m.caught_without ? 'caught' : 'escaped'}.`}>
                  {m.caught_with || m.caught_without ? 'Double Agent Caught' : 'Double Agent Escaped'}</span></span>
              <span className="rc-meta">{TACTIC[m.tactics[0]]?.name ?? m.tactics[0]}</span>
              <span className="rc-meta">{mysteryReplay ? 'Traitor: ???' : `Traitor: ${ROLE[m.double_agent]?.name}`}</span>
              <span className="rc-play"><Play size={14} fill="currentColor" /> Watch</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
