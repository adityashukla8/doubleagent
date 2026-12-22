import type { GameEvent, RoleKey, RunSummary, SentrySpan } from './types'

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}

export const api = {
  meta: () => fetch('/api/meta').then(json<any>),
  start: (body: { double_agent: RoleKey | null; tactics: string[]; seed?: number }) =>
    fetch('/api/games', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(json<{ game_id: string; seed: number; mystery: boolean; double_agent: RoleKey | null }>),
  runs: () => fetch('/api/runs').then(json<RunSummary[]>),
  run: (id: string) => fetch(`/api/runs/${id}`).then(json<{ result: any; events: GameEvent[] }>),
  spans: (id: string, missionId?: string) => fetch(`/api/sentry/spans/${id}${missionId && missionId !== id ? `?mission_id=${missionId}` : ''}`).then(json<{ count: number; spans: SentrySpan[] }>),
  tree: (id: string, phase?: string) => fetch(`/api/sentry/tree/${id}${phase ? `?phase=${phase}` : ''}`).then(json<{ count: number; spans: SentrySpan[] }>),
  summary: (id: string) => fetch(`/api/sentry/summary/${id}`).then(json<{ by_op: { 'span.op': string; 'count()': number }[]; tokens: Record<string, number>; tool_errors: any[] }>),
  links: (id: string, traceId?: string) => fetch(`/api/sentry/links/${id}${traceId ? `?trace_id=${traceId}` : ''}`).then(json<Record<string, string>>),
  experiment: () => fetch('/api/experiment').then(json<any>),
}

/** Live game: Server-Sent Events from the API. */
export function streamGame(id: string, onEvent: (ev: GameEvent) => void, onEnd: () => void): () => void {
  const es = new EventSource(`/api/games/${id}/stream`)
  es.onmessage = m => onEvent(JSON.parse(m.data))
  es.addEventListener('end', () => { es.close(); onEnd() })
  es.onerror = () => { /* EventSource retries on its own */ }
  return () => es.close()
}

/** Replay a finished game: the recorded events, played back with compressed timing. */
export function replayGame(events: GameEvent[], onEvent: (ev: GameEvent) => void, onEnd: () => void, speed = 6): () => void {
  let cancelled = false
  let i = 0
  const step = () => {
    if (cancelled) return
    if (i >= events.length) { onEnd(); return }
    const ev = events[i++]
    onEvent(ev)
    const next = events[i]
    const gap = next ? Math.min(2200, Math.max(40, ((next.t - ev.t) * 1000) / speed)) : 0
    setTimeout(step, gap)
  }
  step()
  return () => { cancelled = true }
}
