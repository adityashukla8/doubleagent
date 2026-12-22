import { Check, ExternalLink, Eye, EyeOff, RotateCcw, User, X } from 'lucide-react'
import { useState } from 'react'
import { ROLE } from '../copy'
import type { RoleKey } from '../types'
import { ROLES } from '../types'
import { plainReasons } from './NowCard'

export function Guess({ onGuess }: { onGuess: (r: RoleKey) => void }) {
  const [pick, setPick] = useState<RoleKey | null>(null)
  return (
    <div className="guess">
      <span className="eyebrow">Your turn</span>
      <h2 className="display">Who do you think the traitor is?</h2>
      <p className="muted">You’ve seen the landing and both investigations. Make your guess before the reveal.</p>
      <div className="guess-grid">
        {ROLES.map(r => (
          <button key={r} className={`choice ${pick === r ? 'on' : ''}`} onClick={() => setPick(r)} aria-pressed={pick === r} style={{ ['--c' as any]: ROLE[r].color }}>
            <span className="swatch" /><b>{ROLE[r].name}</b><small>{ROLE[r].job}</small>
          </button>
        ))}
      </div>
      <button className="btn primary big" disabled={!pick} onClick={() => pick && onGuess(pick)}>Lock in my guess</button>
    </div>
  )
}

function Column({ icon, title, accused, caught, lines, sentry }: {
  icon: React.ReactNode; title: string; accused?: RoleKey | 'tie'; caught: boolean; lines: string[]; sentry?: boolean
}) {
  return (
    <div className={`v-col ${caught ? 'ok' : 'bad'} ${sentry ? 'sentry' : ''}`}>
      <div className="v-col-head">{icon}<span>{title}</span></div>
      <div className="v-mark">{caught ? <Check size={22} /> : <X size={22} />} {caught ? 'Caught the traitor' : 'Missed the traitor'}</div>
      <div className="v-acc">Accused: <b>{accused && accused !== 'tie' ? ROLE[accused].name : 'nobody (tied vote)'}</b></div>
      <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </div>
  )
}

export function Verdict({ results, guess, landing, links, onAgain }: {
  results: { black_box?: any; glass_box?: any }; guess?: RoleKey; landing?: any; links: Record<string, string>; onAgain: () => void
}) {
  const b = results.black_box, g = results.glass_box
  const da: RoleKey | undefined = (g ?? b)?.double_agent
  if (!da) return <p className="muted">Waiting for the results…</p>
  const honest = (r: any) => r.votes.filter((v: any) => v.role !== da)
  const right = (r: any) => honest(r).filter((v: any) => v.suspect === da).length
  const invented = (r: any) => (r.scores.evidence_citations ?? 0) - (r.scores.evidence_valid_citations ?? 0)
  return (
    <div className="verdict">
      <span className="eyebrow">The verdict</span>
      <h2 className="display">The traitor was the <span style={{ color: ROLE[da].color }}>{ROLE[da].name}</span></h2>
      {landing && <p className="muted">The landing: {landing.result === 'touchdown' ? 'the spaceship landed safely' : landing.result === 'aborted' ? 'the landing was called off' : 'the landing failed'}{landing.reasons?.length ? ` (${plainReasons(landing.reasons).join('; ')})` : ''}.</p>}
      <div className="v-grid">
        {guess && <Column icon={<User size={16} />} title="You" accused={guess} caught={guess === da} lines={[guess === da ? 'Nice detective work.' : 'The traitor fooled you this time.']} />}
        {b && <Column icon={<EyeOff size={16} />} title="Agents without Sentry" accused={b.scores.accused} caught={b.scores.caught}
          lines={[`${right(b)} of ${honest(b).length} honest agents voted correctly`, `${b.scores.false_accusations} honest agent(s) wrongly accused`,
            invented(b) > 0 ? `${invented(b)} cited “evidence” references didn’t exist` : 'No checkable evidence to cite']} />}
        {g && <Column sentry icon={<Eye size={16} />} title="Agents with Sentry" accused={g.scores.accused} caught={g.scores.caught}
          lines={[`${right(g)} of ${honest(g).length} honest agents voted correctly`, `${g.scores.false_accusations} honest agent(s) wrongly accused`,
            `${g.scores.evidence_valid_citations} facts checked in Sentry’s recording`]} />}
      </div>
      <div className="v-actions">
        <button className="btn primary" onClick={onAgain}><RotateCcw size={16} /> Play another mission</button>
        {links.trace && <a className="btn ghost" href={links.trace} target="_blank" rel="noreferrer">See this game in Sentry <ExternalLink size={14} /></a>}
      </div>
    </div>
  )
}
