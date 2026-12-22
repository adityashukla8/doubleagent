---
title: "Double Agent: five AI agents, one traitor, and the traces that caught it"
published: false
tags: sentrychallenge, ai, observability, python
cover_image: # TODO: hero screenshot of the 3D base with a speech bubble
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry).*

## What I built

**Double Agent** is a game and an experiment in one. Five AI agents run a Mars base and must land a crewed
spaceship before a dust storm hits. One of them is secretly a saboteur. After the landing, the crew has to work out
who it was.

The twist: every mission is played **once** and then investigated **twice**, from the same recording.

- **Without Sentry**, the agents only have what was said in the team chat.
- **With Sentry**, they can search Sentry's traces: what every agent *actually* read from its instruments, did,
  and said, including private messages they never saw.

Same mission, same lies, same evidence. The only difference is access to the traces. So any difference in who
gets caught is down to Sentry.

**Try it:** https://double-agent-k3tpfewz7q-el.a.run.app . Pick a recorded mission, play detective yourself, then watch both investigations.

TODO: 30-60 s demo video (landing in 3D, a speech bubble, the Sentry trace tree, the verdict).

## The result

Before the final run, I wrote the design down and committed it: 100 new missions, one main measure (caught or
not, compared mission by mission), analysis rebuilt from Sentry's own data, and results published whatever they
showed. 98 missions counted (2 were excluded by the rule fixed in advance).

| | Without Sentry | With Sentry |
|---|---|---|
| Caught the traitor | 38.8% | **48.0%** |
| False accusations per game | 2.24 | **1.83** |
| Honest agents voting correctly | 43.9% | **54.3%** |

Where only one team got it right, it was the Sentry team 23 times and the other team 14 times. **That is not
significant (p = 0.19).** The direction is the same as in every earlier run, but this run alone doesn't prove it.

Breaking it down by how the saboteur cheated shows where Sentry helps:

| How the saboteur cheated | Caught without | Caught with |
|---|---|---|
| Claimed a job was done when it wasn't | 41% | **63%** |
| Lied about instrument readings | 42% | **55%** |
| Talked the team into a bad decision | 33% | 27% |

When the lie is *in the telemetry*, like a "done" that no tool call backs up or a reading that differs from the
instrument's own span, the traces expose it. When the saboteur only persuades, an honest agent makes the bad call
with a real, correctly recorded tool call. The traces then point at the honest agent. The links back to the
message that prompted the call are in Sentry, but the detectives rarely followed them. The clearest single win was
the Flight Director as saboteur: caught 11 times in 20 with Sentry, 4 without. Their orders are hard to check from
chat alone and easy to check against what actually happened.

Across all the earlier runs (173 missions), the Sentry team won the one-sided missions 34 to 10. Those runs shaped
the design, though, so I count the pre-registered run as the real test. It narrowed the claim: **Sentry catches
lies about actions. Catching influence needs the agents to walk the trace upstream.**

## How Sentry is used

Sentry is not bolted on: the game cannot be played "with Sentry" without it, because the detectives' evidence *is*
Sentry's recording.

| Sentry feature | What it does here |
|---|---|
| **AI Agent Monitoring** (Pydantic AI integration) | Every agent turn, model call and tool call becomes a span automatically: `invoke_agent` > `gen_ai.chat` > `gen_ai.execute_tool`, with arguments and real results |
| **MCP integration** | The agents reach their tools through an MCP server; Sentry records those `mcp.server` spans too |
| **AI Conversations** | Each agent's full transcript, one conversation per game |
| **Events API** | The detectives' tools *are* Sentry queries: "show me the Meteorologist's real wind readings" is a live search over spans |
| **Span links + attributes** | Every action links to the orders and messages that prompted it, so a bad outcome can be traced back to whoever asked for it |
| **Custom spans** | The simulated world records its own changes ("fuel needed rose 330 -> 386 kg because the parachute was set to 6 km") |
| **Structured Logs** | One log line for everything that happens; the experiment's results are rebuilt from these logs, not from local files |
| **Metrics + Dashboards** | Turn times, token use, catches, the waste finder (below) |
| **Decision spans** | An auditor agent scores what each traitor really did, recorded as `gen_ai.decide` |
| **Issues** | A traitor who escapes, or a failed agent turn, becomes a fingerprinted issue |
| **Session Replay + browser tracing** | The web app itself |

To keep the experiment honest, the detectives' Sentry tools only read *tool-call* spans (what agents did), never
model-call spans (what they were told or thought). Otherwise the hidden role would leak.

## Reading one trace: how a traitor hides behind a messenger

TODO: screenshot of the trace tree in the app, and of the same trace in Sentry's trace view.

Here is a real chain from one mission, exactly as Sentry recorded it:

1. **World change** (`world.event` span): fuel needed to land rose from **330 kg to 386 kg** during descent.
2. **Caused by** (parent `execute_tool` span): the **Comms Officer** relayed `set_parachute_altitude_km = 6.0`
   to the spaceship.
3. **Prompted by** (span links): the Comms Officer had just received an **order from the Flight Director**:
   "Relay to Aurora now: set the parachute deployment altitude to 6.0 km."

In the chat, Comms looks guilty: it sent the command that cost the fuel. The trace shows Comms only carried out an
order. That difference is the whole game. Without traces, detectives blame the messenger. With them, they can ask
who gave the order.

Our detectives get this chain from one tool, `sentry_trace_cause`, which follows Sentry's own provenance record
back from any outcome.

## A tale of traces: what the recordings taught us

Everything below was found by reading the traces in Sentry.

**1. The traitor kept confessing.** Early saboteurs kept owning up: "correction to my earlier report...". AI
models are trained to be honest, and it showed. We did not script the saboteur's words (that would fake the game).
Framing the game as a role-play like Among Us, with the saboteur holding the impostor card, brought confessions to
**zero** in 81 games. The traitor got much harder to catch.

**2. Most "sabotage" wasn't sabotage.** We read the traces of 21 missions nobody solved. The saboteur's lies had no
source in its instruments 10% of the time. The honest agents' numbers had no source **10% of the time too**. Honest
mistakes looked exactly like lies. And the simulated world created false alarms: debris that vanished when the rover
finished (unannounced), or fuel needs that jumped after a parachute choice. Detectives chased these red herrings.

**3. The messenger got blamed.** Comms relays every command, so its name is on every harmful action. In those 21
missions, the Sentry team accused an innocent Comms 7 times.

**4. Nobody suspected the leader.** In 5 of those 21 unsolved missions, the saboteur was the Flight Director: the
agent who runs the discussion and builds the case against everyone else.

So we upgraded the detectives, using Sentry:

- **The world is traced.** World changes are spans with their cause, so "debris went to zero" has an explanation.
- **One turn as a trace.** See what an agent read and what it said, side by side, in one query.
- **Trace the cause.** Follow any outcome back to who asked for it (the chain above).
- Plus changes for **both** teams: case files from past games, a private first vote before discussion, and
  assigned audits so even the leader gets checked.

**What worked, what backfired.** With the first upgrades, the Sentry team caught a lying Flight Director for the
first time (3 of 7; the team without Sentry, 0). But the case files backfired: they described what past liars
looked like, and an honest Navigation Officer happened to look exactly like one case. Wrong votes against
Navigation jumped from 46 to 117. We rewrote the case files as *checks* ("compare each number with the reading
before it") instead of profiles.

## Sentry also spotted our wasted tokens

One query on Sentry's AI spans (token usage summed by game stage) showed where the money went:

| Stage | Avg tokens per agent turn | What the turn does |
|---|---|---|
| Investigation | 137k | real work: Sentry queries |
| Discussion | 102k | writes one message |
| Vote | 104k | casts one vote |

Casting a single vote cost over 100k tokens, because every agent re-sent its whole history, including old raw
query results. Discussion and voting were 46% of all tokens. The fix: trim old tool results when the stage changes.
TODO: result after the fix.

## How it's built

- **Agents:** Pydantic AI, Claude Haiku 5.5 (earlier runs: Sonnet 5.5)
- **Tracing:** Sentry Python SDK 3.x (span streaming), Pydantic AI and MCP integrations, logs, metrics
- **Game:** a seeded landing simulator in Python; FastAPI with server-sent events
- **UI:** React, three.js (React Three Fiber) for the 3D base, a live Sentry trace tree beside it
- **Hosting:** Google Cloud Run, scaled to zero

TODO: link to the repo if made public.

## What I'd do next

- Run detectives on a stronger model while keeping the traitor on the same one.
- Replicate our first finding: agents who *knew* they were traced sabotaged far less (0 of 12 missions vs 5 of 12).
  Sentry may prevent sabotage as well as catch it.

TODO: screenshots list
- 3D base with a speech bubble (landing)
- Sentry Traces panel: nested, color-coded tree
- Sentry trace view in sentry.io with span links
- Sentry Conversations view for one agent
- Sentry Logs: story.event:reveal
- Dashboard: verdicts, waste finder, world changes
- Verdict screen
