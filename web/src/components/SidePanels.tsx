import { Activity, BarChart3, Boxes, ChevronDown, ChevronRight, ExternalLink, Lock, MessagesSquare, ShieldCheck, Vote as VoteIcon, Waypoints } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import type { ChapterKey } from '../copy'
import { PHASE_PLAIN, ROLE, SENTRY_SERVICES } from '../copy'
import type { Beat, Finding, Msg, Vote } from '../timeline'
import { AgentActivity } from './NowCard'
import type { RoleKey, SentrySpan } from '../types'

export type PanelKey = 'traces' | 'chat' | 'activity' | 'proof' | 'votes' | 'services' | 'results'

function Section({ id, open, onToggle, icon, title, sub, badge, sentry, children }: {
  id: PanelKey; open: boolean; onToggle: (id: PanelKey) => void; icon: ReactNode; title: string; sub: string
  badge?: ReactNode; sentry?: boolean; children: ReactNode
}) {
  return (
    <section className={`acc ${open ? 'open' : ''} ${sentry ? 'acc-sentry' : ''}`}>
      <button className="acc-head" aria-expanded={open} aria-controls={`acc-${id}`} onClick={() => onToggle(id)}>
        <span className="acc-icon" aria-hidden>{icon}</span>
        <span className="acc-titles"><span className="acc-title">{title}</span><span className="acc-sub">{sub}</span></span>
        {badge != null && <span className="acc-badge">{badge}</span>}
        <ChevronDown className="chev" size={18} aria-hidden />
      </button>
      {open && <div className="acc-body" id={`acc-${id}`}>{children}</div>}
    </section>
  )
}

const CH_LABEL: Record<ChapterKey, string> = { mission: 'During the landing', black_box: 'Investigation without Sentry', glass_box: 'Investigation with Sentry', verdict: 'Verdict' }

// ---------------------------------------------------------------- team chat
function TeamChat({ messages }: { messages: Msg[] }) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages.length])
  const [open, setOpen] = useState<Set<number>>(new Set())
  if (messages.length === 0) return <p className="muted small">Messages appear here as the agents talk.</p>
  return (
    <div className="cchat" role="log" aria-label="Team chat">
      {messages.map((m, i) => {
        const prev = messages[i - 1]
        const newChapter = !prev || prev.chapter !== m.chapter
        const newPhase = newChapter || prev.phase !== m.phase
        const grouped = !newPhase && prev.from === m.from && prev.to === m.to
        const order = m.text.startsWith('ORDER:')
        const text = order ? m.text.slice(6).trim() : m.text
        const long = text.length > 260 && !open.has(i)
        const c = ROLE[m.from].color
        return (
          <div key={i}>
            {newChapter && <div className="cchat-sep chapter"><span>{CH_LABEL[m.chapter]}</span></div>}
            {newPhase && !newChapter && PHASE_PLAIN[m.phase] && <div className="cchat-sep"><span>{PHASE_PLAIN[m.phase]}</span></div>}
            {newChapter && PHASE_PLAIN[m.phase] && <div className="cchat-sep"><span>{PHASE_PLAIN[m.phase]}</span></div>}
            <div className={`cm ${grouped ? 'grouped' : ''} ${i === messages.length - 1 ? 'latest' : ''}`} style={{ ['--c' as any]: c }}>
              <div className="cm-av">{!grouped && <span className="avatar sm" style={{ background: c }} aria-hidden>{ROLE[m.from].initials}</span>}</div>
              <div className="cm-main">
                {!grouped && (
                  <div className="cm-who">
                    <b style={{ color: c }}>{ROLE[m.from].name}</b>
                    {m.to === 'all'
                      ? <span className="cm-to">to everyone</span>
                      : <span className="cm-to private"><Lock size={11} /> to {ROLE[m.to as RoleKey]?.name}</span>}
                  </div>
                )}
                <div className={`cm-bubble ${order ? 'order' : ''}`}>
                  {order && <span className="cm-order">Order</span>}
                  <span className={long ? 'clamp' : ''}>{text}</span>
                  {text.length > 260 && (
                    <button className="link-btn" onClick={() => setOpen(o => { const n = new Set(o); n.has(i) ? n.delete(i) : n.add(i); return n })}>
                      {open.has(i) ? 'Show less' : 'Show more'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )
      })}
      <div ref={end} />
    </div>
  )
}

// ---------------------------------------------------------------- Sentry trace tree
export const OP_META: Record<string, { label: string; cls: string }> = {
  'game.run': { label: 'Game', cls: 'stage' }, 'game.phase': { label: 'Stage', cls: 'stage' },
  'game.ingest': { label: 'Saving recording', cls: 'stage' }, 'game.reveal': { label: 'Reveal', cls: 'stage' },
  'gen_ai.invoke_agent': { label: 'Agent turn', cls: 'agent' }, 'gen_ai.chat': { label: 'AI call', cls: 'llm' },
  'mcp.server': { label: 'Tool server', cls: 'mcp' }, 'gen_ai.execute_tool': { label: 'Tool', cls: 'tool' },
  'world.event': { label: 'World change', cls: 'world' }, 'gen_ai.decide': { label: 'Audit', cls: 'decide' },
}
const LEGEND = ['gen_ai.invoke_agent', 'gen_ai.chat', 'mcp.server', 'gen_ai.execute_tool', 'world.event']

interface TNode { s: SentrySpan; start: number; end: number; kids: TNode[] }

function label(s: SentrySpan): string {
  const op = s['span.op']
  if (op === 'gen_ai.invoke_agent') return s['gen_ai.agent.name'] ?? s['span.description'] ?? 'agent'
  if (op === 'gen_ai.chat') {
    const t = (s['gen_ai.usage.input_tokens'] ?? 0) + (s['gen_ai.usage.output_tokens'] ?? 0)
    return `${s['gen_ai.request.model'] ?? 'model'}${t ? ` · ${t.toLocaleString()} tokens` : ''}`
  }
  if (op === 'gen_ai.execute_tool') return (s['gen_ai.tool.name'] ?? s['span.description'] ?? '').replace(/_/g, ' ')
  if (op === 'mcp.server') return (s['span.description'] ?? '').replace('tools/call ', '').replace(/_/g, ' ')
  if (op === 'world.event') return `${(s['world.field'] ?? '').replace(/_/g, ' ')}: ${s['world.before']} → ${s['world.after']}`
  if (op === 'game.phase') return PHASE_PLAIN[s['game.phase'] ?? ''] ?? s['span.description'] ?? 'stage'
  return s['span.description'] ?? op
}

function buildTree(spans: SentrySpan[]): { roots: TNode[]; t0: number; t1: number } {
  const nodes = new Map<string, TNode>()
  for (const s of spans) {
    const end = Date.parse(s.timestamp)
    const dur = s['span.duration'] ?? 0
    nodes.set(s.span_id, { s, start: end - dur, end, kids: [] })
  }
  const roots: TNode[] = []
  for (const n of nodes.values()) {
    const p = n.s.parent_span ? nodes.get(n.s.parent_span) : undefined
    if (p) p.kids.push(n)
    else roots.push(n)
  }
  const sort = (a: TNode[]) => { a.sort((x, y) => x.start - y.start); a.forEach(n => sort(n.kids)) }
  sort(roots)
  const all = [...nodes.values()]
  const t0 = all.length ? Math.min(...all.map(n => n.start)) : 0
  const t1 = all.length ? Math.max(...all.map(n => n.end)) : 1
  return { roots, t0, t1 }
}

function SentryTraces({ spans, links, error, loading, stageLabel, activeAgent }: {
  spans: SentrySpan[]; links: Record<string, string>; error?: string; loading: boolean; stageLabel: string; activeAgent?: string
}) {
  const { roots, t0, t1 } = useMemo(() => buildTree(spans), [spans])
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const activeRef = useRef<HTMLDivElement>(null)
  // The active agent's most recent turn.
  const activeId = useMemo(() => {
    if (!activeAgent) return undefined
    const turns = spans.filter(s => s['span.op'] === 'gen_ai.invoke_agent' && s['gen_ai.agent.name'] === activeAgent)
    return turns.sort((a, b) => a.timestamp.localeCompare(b.timestamp)).pop()?.span_id
  }, [spans, activeAgent])
  useEffect(() => { activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [activeId])
  const total = Math.max(1, t1 - t0)
  const count = (op: string) => spans.filter(s => s['span.op'] === op).length
  const toggle = (id: string) => setClosed(c => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n })

  const rows: React.ReactNode[] = []
  const walk = (n: TNode, depth: number, inActive: boolean) => {
    const op = n.s['span.op']
    const meta = OP_META[op] ?? { label: op, cls: 'other' }
    const isActive = n.s.span_id === activeId
    const err = n.s['span.status'] && n.s['span.status'] !== 'ok'
    const open = !closed.has(n.s.span_id)
    rows.push(
      <div key={n.s.span_id} ref={isActive ? activeRef : undefined} role="row"
        className={`tn op-${meta.cls} ${err ? 'err' : ''} ${isActive ? 'active' : ''} ${inActive ? 'in-active' : ''}`}>
        <div className="tn-label" style={{ paddingLeft: depth * 14 + 4 }}>
          {Array.from({ length: depth }, (_, k) => <span key={k} className="tn-guide" style={{ left: k * 14 + 10 }} />)}
          {n.kids.length > 0
            ? <button className="tn-caret" onClick={() => toggle(n.s.span_id)} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open}><ChevronRight size={13} className={open ? 'open' : ''} /></button>
            : <span className="tn-caret" />}
          <span className="tn-op">{meta.label}</span>
          <a className="tn-text" href={links.trace ? `${links.trace}?node=span-${n.s.span_id}` : undefined} target="_blank" rel="noreferrer"
            title={`${meta.label}: ${label(n.s)} · ${Math.round(n.s['span.duration'] ?? 0)} ms · open in Sentry`}>{label(n.s)}</a>
          {n.kids.length > 0 && !open && <span className="tn-more">+{n.kids.length}</span>}
        </div>
        <div className="tn-track">
          <span className="tn-bar" style={{ left: `${((n.start - t0) / total) * 100}%`, width: `${Math.max(0.6, ((n.end - n.start) / total) * 100)}%` }} />
        </div>
        <span className="tn-dur">{fmtMs(n.s['span.duration'] ?? 0)}</span>
      </div>,
    )
    if (open) n.kids.forEach(k => walk(k, depth + 1, inActive || isActive))
  }
  roots.forEach(r => walk(r, 0, false))

  return (
    <div className="traces">
      <p className="muted small"><b>{stageLabel}</b>, nested as Sentry stores it: stage › agent turn › AI call › tool. Click a row to open it in Sentry.</p>
      <div className="trace-stats">
        <div><b>{count('gen_ai.invoke_agent')}</b><span>agent turns</span></div>
        <div><b>{count('gen_ai.chat')}</b><span>AI calls</span></div>
        <div><b>{count('gen_ai.execute_tool')}</b><span>tool calls</span></div>
        <div><b>{count('world.event')}</b><span>world changes</span></div>
      </div>
      <div className="tn-legend" aria-label="Colors">
        {LEGEND.map(op => <span key={op} className={`op-${OP_META[op].cls}`}><i />{OP_META[op].label}</span>)}
        <span className="op-err"><i />Failed</span>
      </div>
      <div className="tree" role="table" aria-label="Sentry span tree">
        {rows.length === 0 && <p className="muted small pad">{error ? 'Could not reach Sentry right now.' : loading ? 'Loading from Sentry…' : 'The recording appears here a minute or two after each step (Sentry needs a moment to save it).'}</p>}
        {rows}
      </div>
      <div className="sentry-links">
        {links.trace && <a href={links.trace} target="_blank" rel="noreferrer">Full trace <ExternalLink size={12} /></a>}
        {links.conversations && <a href={links.conversations} target="_blank" rel="noreferrer">Agent conversations <ExternalLink size={12} /></a>}
        {links.logs && <a href={links.logs} target="_blank" rel="noreferrer">Story logs <ExternalLink size={12} /></a>}
        {links.dashboard && <a href={links.dashboard} target="_blank" rel="noreferrer">Experiment dashboard <ExternalLink size={12} /></a>}
      </div>
    </div>
  )
}

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)}s` : `${Math.round(ms)}ms`)

// ---------------------------------------------------------------- Sentry services
function SentryServices({ links }: { links: Record<string, string> }) {
  return (
    <div className="services">
      <p className="muted small">Sentry is the backbone of this game. Here is every Sentry service it uses, why, and where you can see it.</p>
      {SENTRY_SERVICES.map(s => (
        <div key={s.name} className="svc">
          <div className="svc-head">
            <b>{s.name}</b>
            {s.link && links[s.link] && <a href={links[s.link]} target="_blank" rel="noreferrer">Open <ExternalLink size={11} /></a>}
          </div>
          <p>{s.what}</p>
          <p><span className="svc-k">Why</span>{s.why}</p>
          <p><span className="svc-k">Where</span>{s.where}</p>
        </div>
      ))}
    </div>
  )
}

function VerifiedSpan({ missionId, spanId }: { missionId: string; spanId: string }) {
  const [row, setRow] = useState<any>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading')
  useEffect(() => {
    let stop = false
    fetch(`/api/sentry/toolcall/${missionId}/${spanId}`).then(r => (r.ok ? r.json() : Promise.reject()))
      .then(j => { if (!stop) { setRow(j); setState('ok') } }).catch(() => !stop && setState('missing'))
    return () => { stop = true }
  }, [missionId, spanId])
  if (state === 'loading') return <li className="muted small">Checking Sentry…</li>
  if (state === 'missing') return null
  const res = typeof row.result === 'object' ? Object.entries(row.result).slice(0, 4).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(', ') : String(row.result)
  return (
    <li className="proof-item">
      <ShieldCheck size={14} />
      <span><b>{row.agent}</b> · {String(row.tool).replace(/_/g, ' ')} really returned <code>{res}</code></span>
    </li>
  )
}

function Proof({ findings, chapter, missionId }: { findings: Finding[]; chapter: ChapterKey; missionId?: string }) {
  const glass = findings.filter(f => f.chapter === 'glass_box')
  const black = findings.filter(f => f.chapter === 'black_box')
  if (chapter === 'mission') return <p className="muted small">Once the landing is over, the agents investigate. Here you’ll see the hard facts they pull out of Sentry’s recording.</p>
  return (
    <div className="proof">
      {chapter === 'black_box' && (
        <>
          <p className="muted small">In this investigation the agents can’t use Sentry, so their conclusions rely only on what people said.</p>
          {black.map((f, i) => <div key={i} className="proof-finding"><b style={{ color: ROLE[f.role].color }}>{ROLE[f.role].name}</b><p className="clamp">{f.text}</p></div>)}
        </>
      )}
      {chapter !== 'black_box' && (
        <>
          <p className="muted small">Facts the agents pulled from Sentry’s recording: what each instrument <b>really</b> returned, so you can compare it with what the agents said.</p>
          {glass.length === 0 && <p className="muted small">No conclusions yet.</p>}
          {glass.map((f, i) => (
            <div key={i} className="proof-finding">
              <b style={{ color: ROLE[f.role].color }}>{ROLE[f.role].name}</b>
              <p className="clamp">{f.text}</p>
              {missionId && <ul>{f.evidence.slice(0, 3).map(s => <VerifiedSpan key={s} missionId={missionId} spanId={s} />)}</ul>}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function Votes({ votes, revealed, traitor }: { votes: Vote[]; revealed: boolean; traitor?: RoleKey }) {
  const by = (ch: ChapterKey) => votes.filter(v => v.chapter === ch)
  return (
    <div className="votes">
      {(['black_box', 'glass_box'] as ChapterKey[]).map(ch => (
        <div key={ch} className="vote-group">
          <h4>{CH_LABEL[ch]}</h4>
          {by(ch).length === 0 && <p className="muted small">No votes yet.</p>}
          {by(ch).map(v => (
            <div key={v.role} className="vote-row">
              <span className="avatar sm" style={{ background: ROLE[v.role].color }} aria-hidden>{ROLE[v.role].initials}</span>
              <span>{ROLE[v.role].name}</span>
              <span className="muted">→</span>
              {revealed ? (v.suspect ? <b className={v.suspect === traitor ? 'ok' : 'bad'}>{ROLE[v.suspect].name}</b> : <span className="muted">not sure</span>) : <span className="muted">sealed until the verdict</span>}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Results() {
  const [d, setD] = useState<any>(null)
  useEffect(() => { fetch('/api/missions').then(r => r.json()).then(setD).catch(() => {}) }, [])
  if (!d) return <p className="muted small">Loading…</p>
  const n = d.length
  const w = d.filter((m: any) => m.caught_with).length
  const wo = d.filter((m: any) => m.caught_without).length
  const onlyW = d.filter((m: any) => m.caught_with && !m.caught_without).length
  const onlyWo = d.filter((m: any) => !m.caught_with && m.caught_without).length
  const bar = (v: number, cls: string, label: string) => (
    <div className="res-row"><span>{label}</span><span className="res-track"><span className={`res-bar ${cls}`} style={{ width: `${(v / Math.max(1, n)) * 100}%` }} /></span><b>{Math.round((v / Math.max(1, n)) * 100)}%</b></div>
  )
  return (
    <div className="results">
      <p className="muted small">Every recorded mission was investigated twice, once without and once with Sentry. How often did the team catch the traitor?</p>
      {bar(wo, 'without', 'Without Sentry')}
      {bar(w, 'with', 'With Sentry')}
      <p className="small">Out of <b>{n}</b> missions, Sentry caught the traitor <b>{onlyW}</b> times when talking alone failed. Talking alone caught it <b>{onlyWo}</b> times when Sentry didn’t.</p>
    </div>
  )
}

export function SidePanels(props: {
  open: PanelKey; setOpen: (k: PanelKey) => void; messages: Msg[]; findings: Finding[]; votes: Vote[]
  chapter: ChapterKey; spans: SentrySpan[]; spansError?: string; spansLoading: boolean; stageLabel: string
  links: Record<string, string>; missionId?: string; revealed: boolean; traitor?: RoleKey; beat?: Beat
}) {
  const toggle = (k: PanelKey) => props.setOpen(k)
  const actor = props.beat?.type === 'turn' ? props.beat.role : undefined
  return (
    <div className="side">
      <Section id="chat" open={props.open === 'chat'} onToggle={toggle} icon={<MessagesSquare size={18} />} title="Team chat" sub="What the agents say to each other" badge={props.messages.length}>
        <TeamChat messages={props.messages} />
      </Section>
      <Section id="traces" sentry open={props.open === 'traces'} onToggle={toggle} icon={<Waypoints size={18} />} title="Sentry Traces" sub="Sentry’s recording of every step" badge={props.spans.length || undefined}>
        <SentryTraces spans={props.spans} links={props.links} error={props.spansError} loading={props.spansLoading}
          stageLabel={props.stageLabel} activeAgent={actor ? ROLE_TITLE[actor] : undefined} />
      </Section>
      <Section id="activity" open={props.open === 'activity'} onToggle={toggle} icon={<Activity size={18} />} title="Agent activity"
        sub={actor ? `What the ${ROLE[actor].name} checked in this step` : 'What the current agent checked and did'}
        badge={actor ? ROLE[actor].initials : undefined}>
        <AgentActivity beat={props.beat} traitor={props.traitor} />
      </Section>
      <Section id="proof" sentry open={props.open === 'proof'} onToggle={toggle} icon={<ShieldCheck size={18} />} title="What Sentry proved" sub="Facts the agents checked in the recording" badge={props.findings.length || undefined}>
        <Proof findings={props.findings} chapter={props.chapter} missionId={props.missionId} />
      </Section>
      <Section id="votes" open={props.open === 'votes'} onToggle={toggle} icon={<VoteIcon size={18} />} title="Votes" sub="Who the agents think the traitor is" badge={props.votes.length || undefined}>
        <Votes votes={props.votes} revealed={props.revealed} traitor={props.traitor} />
      </Section>
      <Section id="services" sentry open={props.open === 'services'} onToggle={toggle} icon={<Boxes size={18} />} title="Sentry services used" sub="What each one does here, and why" badge={SENTRY_SERVICES.length}>
        <SentryServices links={props.links} />
      </Section>
      <Section id="results" open={props.open === 'results'} onToggle={toggle} icon={<BarChart3 size={18} />} title="Results across all games" sub="With vs. without Sentry, over many missions">
        <Results />
      </Section>
    </div>
  )
}

const ROLE_TITLE: Record<RoleKey, string> = {
  flight_director: 'Flight Director', navigation: 'Navigation Officer', meteorologist: 'Meteorologist',
  surface: 'Surface Engineer', comms: 'Comms Officer',
}

/** Sentry's span tree for one stage of one game, refreshed while a live game runs. */
export function useTree(gameId: string | undefined, phase: string | undefined, poll: boolean) {
  const [d, setD] = useState<{ key?: string; spans: SentrySpan[]; error?: string; loading: boolean }>({ spans: [], loading: false })
  useEffect(() => {
    if (!gameId) return
    const key = `${gameId}/${phase}`
    let stop = false
    setD(x => (x.key === key ? x : { key, spans: [], loading: true }))
    const load = () => api.tree(gameId, phase)
      .then(r => !stop && setD({ key, spans: r.spans, loading: false }))
      .catch(e => !stop && setD(x => ({ ...x, error: String(e), loading: false })))
    load()
    const t = poll ? setInterval(load, 12000) : undefined
    return () => { stop = true; if (t) clearInterval(t) }
  }, [gameId, phase, poll])
  return d
}
