import * as Sentry from '@sentry/react'
import { CircleHelp, RotateCcw } from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { BaseMap } from './components/BaseMap'
const Scene3D = lazy(() => import('./components/Scene3D'))
const webgl = (() => { try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false } })()
import { StageCaption, StepControls } from './components/NowCard'
import { Onboarding } from './components/Onboarding'
import { Setup } from './components/Setup'
import type { PanelKey } from './components/SidePanels'
import { SidePanels, useTree } from './components/SidePanels'
import { Guess, Verdict } from './components/Verdict'
import { CHAPTERS, PHASE_PLAIN, ROLE } from './copy'
import type { Branch, Sources } from './timeline'
import { buildBeats, metaFrom, seen } from './timeline'
import { useVoiceOn } from './voice'
import type { GameEvent, RoleKey } from './types'

const EMPTY: Sources = { mission: [], black_box: [], glass_box: [], results: {}, live: false, ended: false, mystery: true }

export default function App() {
  const [onboard, setOnboard] = useState(() => !localStorage.getItem('da_onboarded'))
  const [view, setView] = useState<'setup' | 'game'>('setup')
  const [src, setSrc] = useState<Sources>(EMPTY)
  const [chosenTraitor, setChosenTraitor] = useState<RoleKey | undefined>()
  const [cursor, setCursor] = useState(0)
  const [auto, setAuto] = useState(false)
  const [guess, setGuess] = useState<RoleKey | undefined>()
  const [panel, setPanel] = useState<PanelKey>('traces')
  const [busy, setBusy] = useState(false)
  const [view3d, setView3d] = useState(webgl)
  const stopRef = useRef<() => void>(() => {})

  const beats = useMemo(() => buildBeats(src), [src])
  const meta = useMemo(() => metaFrom(src), [src])
  const idx = Math.min(cursor, beats.length - 1)
  const beat = beats[idx]
  const s = useMemo(() => seen(beats, idx), [beats, idx])
  const chapter = beat?.chapter ?? 'mission'
  const missionId = meta.missionId
  const branchId = chapter === 'black_box' ? `${missionId}-black` : chapter === 'glass_box' ? `${missionId}-glass` : missionId
  const [links, setLinks] = useState<Record<string, string>>({})
  useEffect(() => { if (branchId) api.links(branchId, meta.traceId).then(setLinks).catch(() => {}) }, [branchId, meta.traceId])

  const reveal = beat?.type === 'verdict'
  const traitor: RoleKey | undefined = chosenTraitor ?? (reveal ? (src.results.glass_box ?? src.results.black_box)?.double_agent : undefined)
  const canNext = idx < beats.length - 1 && beat?.type !== 'guess'

  // Auto-play stops at the guess. A step where someone speaks (an agent's bubble, or the narrator with the voice on)
  // waits until they have finished; other steps advance after a short pause. 90 s is a safety limit.
  const [voiceOn] = useVoiceOn()
  const [doneIdx, setDoneIdx] = useState(-1)
  const markDone = useCallback(() => setDoneIdx(idx), [idx])
  const speaks = (beat?.type === 'turn' && view3d && (beat.messages.length > 0 || !!beat.finding || !!beat.vote))
    || (voiceOn && (beat?.type === 'chapter' || beat?.type === 'phase' || beat?.type === 'landing'))
  useEffect(() => {
    if (!auto || !canNext) return
    if (speaks && doneIdx !== idx) {
      const t = setTimeout(() => setCursor(c => c + 1), 90000)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => setCursor(c => c + 1), speaks ? 900 : beat?.type === 'turn' ? 3800 : 2400)
    return () => clearTimeout(t)
  }, [auto, canNext, idx, beat?.type, speaks, doneIdx])
  useEffect(() => { if (beat?.type === 'verdict') setPanel('votes') }, [beat?.type])

  const onEvent = useCallback((ev: GameEvent) => {
    setSrc(prev => {
      const branch = (ev as any).branch as Branch | undefined
      if (ev.kind === 'reveal' && branch) return { ...prev, [branch]: [...prev[branch], ev], results: { ...prev.results, [branch]: ev } }
      if (branch) return { ...prev, [branch]: [...prev[branch], ev] }
      return { ...prev, mission: [...prev.mission, ev] }
    })
  }, [])

  const begin = (next: Sources, traitorChoice?: RoleKey) => {
    stopRef.current()
    setSrc(next); setCursor(0); setGuess(undefined); setChosenTraitor(traitorChoice); setPanel('traces'); setAuto(false)
    setView('game')
  }

  const start = async (cfg: { double_agent: RoleKey | null; tactics: string[] }) => {
    setBusy(true)
    try {
      const r = await Sentry.startSpan({ name: 'start mission', op: 'ui.action' }, () => api.start(cfg))
      begin({ ...EMPTY, live: true, mystery: r.mystery }, r.double_agent ?? undefined)
      const es = new EventSource(`/api/games/${r.game_id}/stream`)
      es.onmessage = m => onEvent(JSON.parse(m.data))
      es.addEventListener('end', () => { es.close(); setSrc(p => ({ ...p, ended: true })) })
      stopRef.current = () => es.close()
    } catch (e) {
      Sentry.captureException(e)
      alert(`Could not start the mission: ${e}`)
    } finally { setBusy(false) }
  }

  const replay = async (id: string, mystery: boolean) => {
    const d = await fetch(`/api/missions/${id}`).then(r => r.json())
    begin({ mission: d.mission_events, black_box: d.black_box.events, glass_box: d.glass_box.events,
      results: { black_box: d.black_box.result, glass_box: d.glass_box.result }, live: false, ended: true, mystery },
      mystery ? undefined : d.black_box.result.double_agent)
    history.replaceState(null, '', `?mission=${id}${mystery ? '' : '&reveal=1'}`)
  }

  useEffect(() => {
    const q = new URLSearchParams(location.search)
    if (q.get('mission')) replay(q.get('mission')!, !q.get('reveal')).catch(e => Sentry.captureException(e))
    return () => stopRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finishOnboarding = () => { localStorage.setItem('da_onboarded', '1'); setOnboard(false) }
  const chIndex = CHAPTERS.findIndex(c => c.key === chapter)

  // Map inputs: only what has been shown so far.
  const spanRole = useMemo(() => {
    const m = new Map<string, RoleKey>()
    for (const t of s.turns) for (const a of t.actions) if (a.span_id) m.set(a.span_id, t.role)
    return m
  }, [s.turns])
  const stage = beat?.type === 'turn' || beat?.type === 'phase' ? beat.phase
    : beat?.type === 'verdict' || beat?.type === 'guess' ? 'verdict' : beat?.type === 'landing' ? 'landing'
    : chapter === 'mission' ? 'entry' : 'investigation'
  const chapterFindings = s.findings.filter(f => f.chapter === chapter)
  const threads = chapter === 'glass_box'
    ? chapterFindings.flatMap(f => f.evidence.map(e => spanRole.get(e)).filter((r): r is RoleKey => !!r && r !== f.role).map(to => ({ from: f.role, to })))
    : []
  const pinged = s.queries.filter(q => q.chapter === chapter && q.args?.agent).slice(-6).map(q => q.args.agent as RoleKey)
  // Sentry Traces follow the step: the stage being shown, in the game (mission or branch) it belongs to.
  const treePhase = beat?.type === 'turn' || beat?.type === 'phase' ? beat.phase
    : chapter === 'mission' ? (beat?.type === 'landing' ? 'landing' : 'entry') : chapter === 'verdict' ? 'vote' : 'investigation'
  const treeGame = chapter === 'verdict' ? `${missionId}-glass` : branchId
  const tree = useTree(missionId ? treeGame : undefined, treePhase, src.live && !src.ended)
  const stageLabel = `${chapter === 'black_box' ? 'the investigation without Sentry: ' : chapter === 'glass_box' || chapter === 'verdict' ? 'the investigation with Sentry: ' : ''}${(PHASE_PLAIN[treePhase] ?? treePhase).toLowerCase()}`
  const activeTurn = beat?.type === 'turn' ? beat : undefined
  const speech = activeTurn ? {
    key: `${idx}`,
    lines: [
      ...activeTurn.messages.map(m => {
        const order = m.text.startsWith('ORDER:')
        const to = m.to === 'all' ? 'everyone' : `${order ? '' : 'private to '}${ROLE[m.to as RoleKey]?.name ?? m.to}`
        return { to, toRole: (m.to === 'all' ? 'all' : m.to) as RoleKey | 'all', text: order ? m.text.slice(6).trim() : m.text, kind: (order ? 'order' : 'message') as 'order' | 'message' }
      }),
      ...(activeTurn.finding && !activeTurn.messages.length ? [{ to: '', text: activeTurn.finding.text, kind: 'finding' as const }] : []),
      ...(activeTurn.vote ? [{ to: '', text: 'I’ve cast my secret vote.', kind: 'vote' as const }] : []),
    ],
  } : undefined
  const lastAction = activeTurn?.actions[activeTurn.actions.length - 1]
    ?? (activeTurn?.queries.length ? { text: activeTurn.queries[activeTurn.queries.length - 1].text, ok: true } : undefined)

  const goHome = () => { stopRef.current(); setView('setup'); history.replaceState(null, '', '/') }

  return (
    <div className="app">
      <header className={`topbar ${view === 'setup' ? 'dark' : ''}`}>
        <div className="brand" role="link" tabIndex={0} title="Home" aria-label="Double Agent, go home" style={{ cursor: 'pointer' }}
          onClick={goHome} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome() } }}>
          <img className="brand-logo" src={view === 'setup' ? '/logo-dark.png' : '/logo.png'} alt="Double Agent" />
          <div className="brand-text"><div className="brand-sub">Can AI agents catch a traitor?<br />Can Sentry.io help?</div></div>
        </div>
        {view === 'game' && (
          <ol className="chapters" aria-label="Chapters">
            {CHAPTERS.map((c, i) => (
              <li key={c.key} className={i < chIndex ? 'done' : i === chIndex ? 'now' : ''} aria-current={i === chIndex ? 'step' : undefined}>
                <span>{i + 1}</span>{c.title}
              </li>
            ))}
          </ol>
        )}
        <div className="top-actions">
          <button className="btn ghost icon-only" onClick={() => setOnboard(true)} aria-label="How it works" title="How it works"><CircleHelp size={18} /></button>
          {view === 'game' && <button className="btn ghost icon-only" aria-label="New mission" title="New mission" onClick={goHome}><RotateCcw size={18} /></button>}
        </div>
      </header>

      {view === 'setup' && <Setup onStart={start} onReplay={replay} onHelp={() => setOnboard(true)} busy={busy} />}

      {view === 'game' && (
        <main className="stage">
          <section className="left card" aria-label="Mission">
            {(() => {
              const mp = { stage, activeRole: activeTurn?.role, activeTool: lastAction, speech, onSpeechDone: markDone, landing: s.landing?.outcome,
                sentryOn: chapter === 'glass_box', pinged, threads, traitor, votes: reveal ? (src.results.glass_box?.votes ?? []) : undefined }
              return view3d
                ? <Suspense fallback={<div className="s3-loading">Loading the 3D base…</div>}><Scene3D {...mp} /></Suspense>
                : <BaseMap {...mp} />
            })()}
            <div className={`mode-badge ${chapter}`}>
              {chapter === 'mission' ? 'The landing' : chapter === 'black_box' ? 'Investigating WITHOUT Sentry' : chapter === 'glass_box' ? 'Investigating WITH Sentry' : 'Verdict'}
            </div>
            <div className="view-toggle" role="group" aria-label="View">
              <button className={view3d ? 'on' : ''} onClick={() => setView3d(true)} disabled={!webgl}>3D</button>
              <button className={!view3d ? 'on' : ''} onClick={() => setView3d(false)}>Map</button>
            </div>
            <div className="overlay-top"><StageCaption beat={beat} traitor={chosenTraitor} onDone={markDone} /></div>
            {(beat?.type === 'guess' || beat?.type === 'verdict') && (
              <div className="overlay-modal">
                <section className="card big-card">
                  {beat.type === 'guess'
                    ? <Guess onGuess={r => { setGuess(r); setCursor(c => c + 1) }} />
                    : <Verdict results={src.results} guess={guess} landing={s.landing?.outcome} links={links}
                        onAgain={goHome} />}
                </section>
              </div>
            )}
            <div className="overlay-bottom">
              {view3d && <div className="s3-hint">Drag to look around · scroll to zoom</div>}
              <StepControls index={idx} total={beats.length} canNext={canNext}
                onNext={() => setCursor(c => Math.min(c + 1, beats.length - 1))} onBack={() => setCursor(c => Math.max(0, c - 1))}
                auto={auto} onAuto={() => setAuto(a => !a)} />
            </div>
          </section>
          <aside className="right" aria-label="Details">
            <SidePanels open={panel} setOpen={setPanel} messages={s.messages} findings={s.findings} votes={s.votes}
              chapter={chapter} spans={tree.spans} spansError={tree.error} spansLoading={tree.loading} stageLabel={stageLabel}
              links={links} missionId={missionId} revealed={reveal} traitor={traitor} beat={beat} />
          </aside>
        </main>
      )}

      {onboard && <Onboarding onDone={finishOnboarding} />}
    </div>
  )
}
