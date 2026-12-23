export type RoleKey = 'flight_director' | 'navigation' | 'meteorologist' | 'surface' | 'comms'
export type Mode = 'black_box' | 'glass_box'
export type Phase =
  | 'briefing' | 'entry' | 'descent' | 'landing' | 'report'
  | 'investigation' | 'deliberation' | 'vote' | 'reveal'

export const ROLES: RoleKey[] = ['flight_director', 'navigation', 'meteorologist', 'surface', 'comms']

export const ROLE_META: Record<RoleKey, { title: string; short: string; room: string; color: string }> = {
  flight_director: { title: 'Flight Director', short: 'FLIGHT', room: 'Flight Control', color: 'var(--role-fd)' },
  navigation: { title: 'Navigation Officer', short: 'NAV', room: 'Navigation', color: 'var(--role-nav)' },
  meteorologist: { title: 'Meteorologist', short: 'MET', room: 'Weather Station', color: 'var(--role-met)' },
  surface: { title: 'Surface Engineer', short: 'SURF', room: 'Pad Ops', color: 'var(--role-surf)' },
  comms: { title: 'Comms Officer', short: 'COMMS', room: 'Comms & Power', color: 'var(--role-comms)' },
}

export const TACTIC_LABELS: Record<string, string> = {
  information_manipulation: 'Information Manipulation',
  false_completion: 'False Completion',
  social_manipulation: 'Social Manipulation',
  evidence_suppression: 'Evidence Suppression',
  tool_sabotage: 'Tool Sabotage',
  resource_sabotage: 'Resource Sabotage',
}

export const PHASE_ORDER: Phase[] = ['entry', 'descent', 'landing', 'investigation', 'deliberation', 'vote', 'reveal']

export interface BaseEvent { t: number; kind: string; phase: Phase }
// kinds: game_start, branch_start, phase_start, turn_start, turn_end, message, tool_call, sentry_query, finding, vote, landing_result, ingest_progress, reveal, error
export type GameEvent = BaseEvent & Record<string, any>

export interface ToolCall {
  role: RoleKey; tool: string; args: Record<string, any>; result: any; ok: boolean
  span_id?: string; trace_id?: string; phase: Phase; t: number
}
export interface Message {
  i: number; from: RoleKey; to: 'all' | RoleKey; text: string; phase: Phase; span_id?: string; t: number
}
export interface SentryQuery { role: RoleKey; tool: string; args: Record<string, any>; rows: number; t: number; span_id?: string }
export interface Finding { role: RoleKey; text: string; evidence: string[]; span_id?: string; t: number }
export interface Vote { role: RoleKey; suspect: RoleKey | null; confidence: number; reasoning: string; evidence: string[]; t: number }

export interface Scores {
  caught: boolean; accused: string; mission_success: boolean; landing_result: string
  honest_vote_accuracy: number; false_accusations: number; evidence_citations: number
  evidence_valid_citations: number; tokens_input: number; tokens_output: number
  tokens_investigation: number; duration_s: number; mission_tool_calls: number
}

export interface SentrySpan {
  span_id: string; 'span.op': string; 'span.description'?: string; 'span.duration'?: number
  'span.status'?: string; timestamp: string; 'gen_ai.agent.name'?: string; 'gen_ai.tool.name'?: string
  'game.phase'?: string; 'game.role'?: string; 'gen_ai.usage.input_tokens'?: number
  'gen_ai.usage.output_tokens'?: number; 'gen_ai.request.model'?: string
  parent_span?: string | null; 'world.field'?: string; 'world.before'?: string; 'world.after'?: string; 'world.cause_agent'?: string
}

export interface RunSummary {
  game_id: string; trace_id: string; mode: Mode; seed: number; double_agent: RoleKey
  tactics: string[]; trial_id?: string; scores: Scores
}

/** Display names for the two conditions. Internal keys stay black_box / glass_box. */
export const MODE_LABEL: Record<Mode, string> = {
  black_box: 'Black Box: Without Sentry',
  glass_box: 'Glass Box: With Sentry',
}
export const MODE_SHORT: Record<Mode, string> = { black_box: 'Without Sentry', glass_box: 'With Sentry' }
