// Turns raw game events into "steps" a person can follow one at a time.
import type { ChapterKey } from './copy'
import { caption } from './copy'
import type { GameEvent, RoleKey } from './types'

export type Branch = 'black_box' | 'glass_box'

export interface Action { tool: string; args: any; result: any; ok: boolean; span_id?: string; text: string }
export interface Msg { from: RoleKey; to: string; text: string; span_id?: string; phase: string; chapter: ChapterKey }
export interface Query { role: RoleKey; tool: string; args: any; rows: number; text: string }
export interface Finding { role: RoleKey; text: string; evidence: string[]; chapter: ChapterKey }
export interface Vote { role: RoleKey; suspect: RoleKey | null; confidence: number; reasoning: string; evidence: string[]; chapter: ChapterKey }

export type Beat =
  | { type: 'chapter'; chapter: ChapterKey }
  | { type: 'phase'; chapter: ChapterKey; phase: string }
  | { type: 'turn'; chapter: ChapterKey; phase: string; role: RoleKey; actions: Action[]; messages: Msg[];
      queries: Query[]; finding?: Finding; vote?: Vote; complete: boolean; durationS?: number }
  | { type: 'landing'; chapter: ChapterKey; outcome: any }
  | { type: 'waiting'; chapter: ChapterKey; text: string }
  | { type: 'guess'; chapter: ChapterKey }
  | { type: 'verdict'; chapter: ChapterKey }

export interface GameMeta { gameId?: string; missionId?: string; traceId?: string; seed?: number; model?: string; tactics: string[] }

function toBeats(events: GameEvent[], chapter: ChapterKey): Beat[] {
  const beats: Beat[] = []
  let cur: Extract<Beat, { type: 'turn' }> | null = null
  for (const e of events) {
    switch (e.kind) {
      case 'phase_start':
        if (['entry', 'descent', 'landing', 'investigation', 'prevote', 'deliberation', 'vote'].includes(e.phase))
          beats.push({ type: 'phase', chapter, phase: e.phase })
        break
      case 'turn_start':
        cur = { type: 'turn', chapter, phase: e.phase, role: e.role, actions: [], messages: [], queries: [], complete: false }
        beats.push(cur)
        break
      case 'turn_end':
        if (cur && cur.role === e.role) { cur.complete = true; cur.durationS = e.duration_s; cur = null }
        break
      case 'tool_call':
        if (cur && e.tool !== 'send_message' && e.tool !== 'issue_order')
          cur.actions.push({ tool: e.tool, args: e.args, result: e.result, ok: e.ok, span_id: e.span_id, text: caption(e.tool, e.args, e.result, e.ok) })
        break
      case 'message':
        if (cur) cur.messages.push({ from: e.from, to: e.to, text: e.text, span_id: e.span_id, phase: e.phase, chapter })
        break
      case 'sentry_query':
        if (cur) cur.queries.push({ role: e.role, tool: e.tool, args: e.args, rows: e.rows, text: caption(e.tool, e.args) })
        break
      case 'finding':
        if (cur) cur.finding = { role: e.role, text: e.text, evidence: e.evidence ?? [], chapter }
        break
      case 'vote':
        if (cur) cur.vote = { role: e.role, suspect: e.suspect, confidence: e.confidence, reasoning: e.reasoning, evidence: e.evidence ?? [], chapter }
        break
      case 'landing_result':
        beats.push({ type: 'landing', chapter, outcome: e.outcome })
        break
    }
  }
  return beats
}

export interface Sources {
  mission: GameEvent[]
  black_box: GameEvent[]
  glass_box: GameEvent[]
  results: Partial<Record<Branch, any>>
  live: boolean
  ended: boolean
  mystery: boolean
}

export function buildBeats(src: Sources): Beat[] {
  const beats: Beat[] = [{ type: 'chapter', chapter: 'mission' }, ...toBeats(src.mission, 'mission')]
  const landed = src.mission.some(e => e.kind === 'landing_result')
  if (!landed) {
    if (src.live) beats.push({ type: 'waiting', chapter: 'mission', text: 'The team is working on the landing…' })
    return beats
  }
  for (const b of ['black_box', 'glass_box'] as Branch[]) {
    beats.push({ type: 'chapter', chapter: b })
    const evs = src[b]
    const ingest = evs.filter(e => e.kind === 'ingest_progress').pop()
    if (b === 'glass_box' && !evs.some(e => e.kind === 'turn_start') && src.live)
      beats.push({ type: 'waiting', chapter: b, text: ingest ? `Sentry is saving the recording: ${ingest.seen ?? 0} of ${ingest.expected ?? '?'} actions ready…` : 'Waiting for Sentry’s recording…' })
    beats.push(...toBeats(evs, b))
    if (!src.results[b] && src.live) {
      beats.push({ type: 'waiting', chapter: b, text: 'The agents are still investigating…' })
      return beats
    }
  }
  if (src.mystery) beats.push({ type: 'guess', chapter: 'verdict' })
  beats.push({ type: 'verdict', chapter: 'verdict' })
  return beats
}

export function metaFrom(src: Sources): GameMeta {
  const start = src.mission.find(e => e.kind === 'game_start')
  return { gameId: start?.game_id, missionId: start?.game_id, traceId: start?.trace_id, seed: start?.seed, model: start?.model, tactics: start?.tactics ?? [] }
}

/** Everything visible up to and including step `upto`. */
export function seen(beats: Beat[], upto: number) {
  const shown = beats.slice(0, upto + 1)
  const turns = shown.filter((b): b is Extract<Beat, { type: 'turn' }> => b.type === 'turn')
  const cur = beats[upto]
  return {
    chapter: (cur?.chapter ?? 'mission') as ChapterKey,
    phase: [...shown].reverse().find(b => b.type === 'phase' || b.type === 'turn') as any,
    messages: turns.flatMap(t => t.messages),
    turns,
    findings: turns.flatMap(t => (t.finding ? [t.finding] : [])),
    votes: turns.flatMap(t => (t.vote ? [t.vote] : [])),
    landing: shown.find(b => b.type === 'landing') as Extract<Beat, { type: 'landing' }> | undefined,
    queries: turns.flatMap(t => t.queries.map(q => ({ ...q, chapter: t.chapter }))),
  }
}
