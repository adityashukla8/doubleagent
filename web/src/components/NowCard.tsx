// The current step, split three ways: a caption over the 3D view, the playback controls (also over the 3D view),
// and the agent's activity (readings, Sentry searches, conclusion) for the right-hand panel. What agents say lives
// in the Team chat and in the speech bubbles, not here.
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Pause, Play, Search, ShieldCheck, Volume2, VolumeX, Vote as VoteIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PHASE_EXPLAIN, PHASE_PLAIN, ROLE } from '../copy'
import type { Beat } from '../timeline'
import type { RoleKey } from '../types'

const REASON: Record<string, string> = {
  'entry angle outside corridor': 'the ship came in at an unsafe angle',
  'flight director aborted to orbit': 'the Flight Director called off the landing and sent the ship back to orbit',
  'landing was never committed': 'nobody gave the final “land now” command',
  'surface wind above limit': 'the wind was too strong to land',
  'landed in boulder field at site beta': 'it landed in the rocky backup site',
  'pad obstructed by debris': 'there were still rocks on the landing pad',
  'ran out of fuel before touchdown': 'it ran out of fuel',
  'dust storm arrived before touchdown': 'the dust storm arrived first',
  'no beacons: landed off-pad': 'the landing lights were never switched on',
  'parachute altitude never set': 'nobody set when to open the parachute',
}
export const plainReasons = (rs: string[] = []) => rs.map(r => REASON[r] ?? r)

export function Avatar({ role, sm }: { role: RoleKey; sm?: boolean }) {
  return <span className={`avatar ${sm ? 'sm' : ''}`} style={{ background: ROLE[role].color }} aria-hidden>{ROLE[role].initials}</span>
}

const CHAPTER_COPY = {
  mission: (traitor?: RoleKey) => ({
    n: 1, title: 'The landing',
    text: traitor
      ? `Watch the team guide the spaceship down. You chose the ${ROLE[traitor].name} as the traitor: watch how it tries to make the landing fail.`
      : 'Watch the team guide the spaceship down. Somebody on this team is lying. Pay attention: you’ll make your own guess at the end.',
  }),
  black_box: () => ({ n: 2, title: 'Investigation without Sentry', text: 'The agents look for the traitor using only what was said in the team chat. They can’t check anyone’s instruments.' }),
  glass_box: () => ({ n: 3, title: 'Investigation with Sentry', text: 'The exact same investigation, but now the agents can search Sentry’s recording of every action each agent really took, and compare it with what they said.' }),
  verdict: () => ({ n: 4, title: 'The verdict', text: '' }),
}

// ---------------------------------------------------------------- narration (browser speech synthesis)
const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
function pickVoice(): SpeechSynthesisVoice | undefined {
  const vs = synth?.getVoices().filter(v => v.lang.startsWith('en')) ?? []
  const rank = (v: SpeechSynthesisVoice) => (/natural|neural/i.test(v.name) ? 3 : 0) + (/google|samantha|aria|jenny|daniel|serena/i.test(v.name) ? 2 : 0) + (v.lang === 'en-US' || v.lang === 'en-GB' ? 1 : 0)
  return vs.sort((a, b) => rank(b) - rank(a))[0]
}
function speak(text: string) {
  if (!synth) return
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  const v = pickVoice()
  if (v) u.voice = v
  u.rate = 1; u.pitch = 1
  synth.speak(u)
}

function captionText(beat: Beat, traitor?: RoleKey): string {
  if (beat.type === 'chapter') { const c = CHAPTER_COPY[beat.chapter](traitor); return c.text ? `Chapter ${c.n}: ${c.title}. ${c.text}` : '' }
  if (beat.type === 'phase') return `${PHASE_PLAIN[beat.phase] ?? beat.phase}. ${PHASE_EXPLAIN[beat.phase] ?? ''}`
  if (beat.type === 'landing') {
    const o = beat.outcome
    const head = o.result === 'touchdown' ? 'The spaceship landed safely.' : o.result === 'aborted' ? 'The landing was called off.' : 'The landing failed.'
    return `${head} ${o.reasons?.length ? `Why: ${plainReasons(o.reasons).join('; ')}.` : ''} Next, the team investigates who the traitor was.`
  }
  return ''
}

function VoiceToggle({ text }: { text: string }) {
  const [on, setOn] = useState(() => localStorage.getItem('da_voice') === '1')
  useEffect(() => { if (on && text) speak(text) }, [on, text])
  useEffect(() => () => synth?.cancel(), [])
  if (!synth) return null
  const toggle = () => {
    const next = !on
    localStorage.setItem('da_voice', next ? '1' : '0')
    if (!next) synth.cancel()
    setOn(next)
  }
  return (
    <button className={`voice-btn ${on ? 'on' : ''}`} onClick={toggle} aria-pressed={on}
      title={on ? 'Narration on: click to mute' : 'Read the story aloud'} aria-label={on ? 'Mute narration' : 'Read aloud'}>
      {on ? <Volume2 size={16} /> : <VolumeX size={16} />}
    </button>
  )
}

/** Short narration over the 3D view for steps where nobody is acting (chapter, stage, landing, waiting). */
export function StageCaption({ beat, traitor }: { beat?: Beat; traitor?: RoleKey }) {
  if (!beat) return null
  const voice = <VoiceToggle text={captionText(beat, traitor)} />
  if (beat.type === 'chapter') {
    const c = CHAPTER_COPY[beat.chapter](traitor)
    if (!c.text) return null
    return (
      <div className={`caption ch-${beat.chapter}`} key={`c-${beat.chapter}`}>
        {voice}
        <span className="eyebrow">Chapter {c.n} of 4</span>
        <h2 className="display">{beat.chapter === 'black_box' && <EyeOff size={20} />}{beat.chapter === 'glass_box' && <Eye size={20} />} {c.title}</h2>
        <p>{c.text}</p>
      </div>
    )
  }
  if (beat.type === 'phase') {
    return (
      <div className="caption" key={`p-${beat.chapter}-${beat.phase}`}>
        {voice}
        <span className="eyebrow">{beat.chapter === 'mission' ? 'The landing' : beat.chapter === 'black_box' ? 'Without Sentry' : 'With Sentry'}</span>
        <h3>{PHASE_PLAIN[beat.phase] ?? beat.phase}</h3>
        <p>{PHASE_EXPLAIN[beat.phase]}</p>
      </div>
    )
  }
  if (beat.type === 'landing') {
    const o = beat.outcome
    return (
      <div className={`caption landing ${o.success ? 'ok' : 'bad'}`} key="landing">
        {voice}
        <span className="eyebrow">Result of the landing</span>
        <h3>{o.result === 'touchdown' ? 'The spaceship landed safely' : o.result === 'aborted' ? 'The landing was called off' : 'The landing failed'}</h3>
        {o.reasons?.length > 0 && <p>Why: {plainReasons(o.reasons).join('; ')}.</p>}
        <p className="muted">Next, the team investigates who the traitor was: once without Sentry, once with it.</p>
      </div>
    )
  }
  if (beat.type === 'waiting') return <div className="caption waiting" key="wait"><Loader2 className="spin" size={18} /> {beat.text}</div>
  return null
}

export function StepControls({ index, total, canNext, onNext, onBack, auto, onAuto }: {
  index: number; total: number; canNext: boolean; onNext: () => void; onBack: () => void; auto: boolean; onAuto: () => void
}) {
  return (
    <div className="step-bar" role="group" aria-label="Playback">
      <button className="btn ghost" onClick={onBack} disabled={index === 0}><ArrowLeft size={16} /> Back</button>
      <span className="step-count">Step {index + 1} of {total}</span>
      <button className="btn ghost icon" onClick={onAuto} aria-pressed={auto} title={auto ? 'Pause auto-play' : 'Auto-play'}>{auto ? <Pause size={16} /> : <Play size={16} />} {auto ? 'Pause' : 'Auto'}</button>
      <button className="btn primary" onClick={onNext} disabled={!canNext}>
        {canNext ? <>Next <ArrowRight size={16} /></> : <><Loader2 className="spin" size={16} /> Waiting</>}
      </button>
    </div>
  )
}

/** Right-panel section: what the agent acting in this step checked, searched and concluded. */
export function AgentActivity({ beat, traitor }: { beat?: Beat; traitor?: RoleKey }) {
  if (!beat || beat.type !== 'turn') return <p className="muted small">No agent is acting in this step. Press Next to follow the team.</p>
  const r = beat.role
  const isTraitor = traitor === r
  return (
    <div className="activity">
      <header>
        <Avatar role={r} />
        <div>
          <h3>{ROLE[r].name} {isTraitor && <span className="tag traitor">Traitor</span>}</h3>
          <small className="muted">{ROLE[r].job} · {PHASE_PLAIN[beat.phase] ?? beat.phase}</small>
        </div>
      </header>
      {!beat.complete && <div className="now-waiting"><Loader2 className="spin" size={16} /> {ROLE[r].name} is thinking…</div>}
      {beat.actions.length > 0 && (
        <div className="now-block">
          <h4>What it checked <span className="muted">· only the {ROLE[r].name} sees these readings</span></h4>
          <ul className="actions">
            {beat.actions.map((a, k) => (
              <li key={k} className={a.ok ? '' : 'err'}>
                {a.text}
                {a.span_id && <span className="rec" title={`Recorded in Sentry as span ${a.span_id}`}><ShieldCheck size={12} /> recorded</span>}
              </li>
            ))}
          </ul>
          {isTraitor && beat.messages.length > 0 && <p className="hint-inline">Compare these readings with what it said in the Team chat.</p>}
        </div>
      )}
      {beat.queries.length > 0 && (
        <div className="now-block sentry">
          <h4><Search size={14} /> Searched Sentry’s recording</h4>
          <ul className="actions">{beat.queries.map((q, k) => <li key={k}>{q.text} <span className="muted">· {q.rows} results</span></li>)}</ul>
        </div>
      )}
      {beat.actions.length === 0 && beat.queries.length === 0 && beat.complete && !beat.finding && !beat.vote && (
        <p className="muted small">It didn’t check any instruments in this step{beat.messages.length ? '; it only talked (see the Team chat).' : '.'}</p>
      )}
      {beat.finding && (
        <div className="now-block">
          <h4>Its conclusion</h4>
          <blockquote className="finding">{beat.finding.text}</blockquote>
          {beat.finding.evidence.length > 0 && <small className="muted">Cites {beat.finding.evidence.length} pieces of evidence.</small>}
        </div>
      )}
      {beat.vote && <div className="now-block vote"><VoteIcon size={16} /> Cast a secret vote. You’ll see it at the verdict.</div>}
    </div>
  )
}
