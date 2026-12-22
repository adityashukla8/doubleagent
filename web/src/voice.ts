// Read-aloud with the browser's built-in speech synthesis (free, on-device, nothing sent anywhere).
// One on/off setting for the narration and the agents' voices, remembered in localStorage.
import { useEffect, useState } from 'react'
import type { RoleKey } from './types'

const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
const KEY = 'da_voice'
const listeners = new Set<(on: boolean) => void>()

export const voiceSupported = !!synth
export const voiceOn = () => localStorage.getItem(KEY) === '1'
export function setVoiceOn(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0')
  if (!on) cancelAll()
  listeners.forEach(f => f(on))
}
/** Re-render when the voice setting changes anywhere on the page. */
export function useVoiceOn(): [boolean, (on: boolean) => void] {
  const [on, set] = useState(voiceOn)
  useEffect(() => { listeners.add(set); return () => { listeners.delete(set) } }, [])
  return [on, setVoiceOn]
}

function englishVoices(): SpeechSynthesisVoice[] {
  const vs = synth?.getVoices().filter(v => v.lang.startsWith('en')) ?? []
  const rank = (v: SpeechSynthesisVoice) => (/natural|neural|online/i.test(v.name) ? 4 : 0) + (/google|microsoft/i.test(v.name) ? 2 : 0) + (v.localService ? 0 : 1)
  return vs.sort((a, b) => rank(b) - rank(a))
}
// Voices load asynchronously in Chrome; warm the list once.
if (synth) { synth.getVoices(); synth.addEventListener?.('voiceschanged', () => synth.getVoices()) }

// A different voice (when the browser has several) and a different pitch and pace for each agent.
const PERSONA: Record<RoleKey | 'narrator', { slot: number; pitch: number; rate: number }> = {
  narrator: { slot: 0, pitch: 1.0, rate: 1.0 },
  flight_director: { slot: 1, pitch: 0.85, rate: 0.98 },
  navigation: { slot: 2, pitch: 1.1, rate: 1.05 },
  meteorologist: { slot: 3, pitch: 1.2, rate: 1.0 },
  surface: { slot: 4, pitch: 0.95, rate: 1.08 },
  comms: { slot: 5, pitch: 1.05, rate: 1.02 },
}

/** Chrome stops very long utterances part-way, so text is spoken sentence by sentence. */
function chunks(text: string): string[] {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text]
  const out: string[] = []
  for (const p of parts) {
    const last = out[out.length - 1]
    if (last && last.length + p.length < 180) out[out.length - 1] = last + p
    else out.push(p.trim())
  }
  return out.filter(Boolean)
}

/** Speak `text` as `who`. Resolves when finished or cancelled. Cancels anything already speaking. */
let finishPending: (() => void) | null = null
function cancelAll() {
  synth?.cancel()
  const f = finishPending
  finishPending = null
  f?.()
}

export function speak(text: string, who: RoleKey | 'narrator' = 'narrator'): Promise<void> {
  if (!synth || !text.trim()) return Promise.resolve()
  cancelAll()
  const voices = englishVoices()
  const p = PERSONA[who]
  const voice = voices.length ? voices[p.slot % voices.length] : undefined
  const parts = chunks(text)
  return new Promise(resolve => {
    let done = false
    const finish = () => { if (!done) { done = true; if (finishPending === finish) finishPending = null; resolve() } }
    finishPending = finish
    let left = parts.length
    for (const part of parts) {
      const u = new SpeechSynthesisUtterance(part)
      if (voice) u.voice = voice
      u.pitch = p.pitch
      u.rate = p.rate
      u.onend = u.onerror = () => { if (--left === 0) finish() }
      synth.speak(u)
    }
  })
}

export const stopSpeaking = cancelAll
