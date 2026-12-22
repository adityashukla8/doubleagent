# Double Agent: Trust, but Trace

Five real Claude agents form the ground team at a Mars base. They must talk the crewed lander **Aurora** down
through Entry, Descent and Landing before a dust storm hits. One of them is secretly a **double agent**: you
choose who, and how it sabotages. Afterwards the team investigates, deliberates and votes.

Every game runs in one of two modes, and that is the only difference:

- **Black Box:** agents only know what was said on the voice loop.
- **Glass Box:** agents can also query **Sentry** for what actually happened: every tool call each agent made,
  with its real arguments and results, read back from Sentry's Events API.

Paired trials (same seed, same double agent, same tactics) measure whether execution-level observability helps a
team of AI agents catch deception.

## How Sentry is used

| Sentry feature | How it is used here |
|---|---|
| Agent Tracing (automatic, `PydanticAIIntegration`) | Every `invoke_agent`, `chat` and `execute_tool` span, with prompts, replies, tool arguments, results and tokens |
| MCP monitoring (automatic) | Claude Code reaches the game tools over MCP; Sentry records `mcp.server` spans |
| Conversations | `sentry_sdk.ai.set_conversation_id(f"{game}-{role}")`: one transcript per agent per game |
| Stream mode, service spans | A short `game` root span plus one service span per phase, in one trace |
| Scope attributes | `game.id`, `game.mode`, `game.phase`, `game.role` and `gen_ai.agent.name` on every span |
| Tool errors | Real instrument faults: span status `error` and `error.type` |
| Events API (spans dataset) | The Glass Box investigation tools, and the UI's live trace panel |
| Issues | One issue per failure mode (double agent escaped, honest crew accused, Aurora lost), custom fingerprints |
| Metrics and logs | Catch rate, false accusations, investigation tokens; game events as logs |
| `@sentry/react` | Distributed tracing browser → FastAPI → agents, plus Session Replay |

Everything follows Sentry's docs and the official sample
[getsentry/sentry-agent-tracing-examples](https://github.com/getsentry/sentry-agent-tracing-examples)
(`examples/chat/python-pydantic-ai`).

**No leaks:** the double agent's secret instructions and every agent's reasoning are recorded in Sentry (on
`chat` spans), but the Glass Box tools only request `execute_tool` fields (tool name, arguments, result,
status), so investigating agents can never read them. The hidden role is written to Sentry only at the reveal.

## Run it

Requirements: Python 3.12 with [uv](https://docs.astral.sh/uv/), Node 22, the [Sentry CLI](https://cli.sentry.dev)
logged in, and Claude Code logged in (`claude auth login`). Agents run on your Claude plan through Pydantic AI's
`ClaudeAgentModel`; set `DOUBLE_AGENT_BACKEND=anthropic` and `ANTHROPIC_API_KEY` to use the Claude API instead.

```bash
cp .env.example .env          # SENTRY_DSN, VITE_SENTRY_DSN, SENTRY_ORG
uv sync
uv run double-agent --mode glass_box --double-agent meteorologist --tactics information_manipulation

# UI
uv run uvicorn double_agent.server:app --port 8000
cd web && npm install && npm run dev      # http://localhost:5173

# Experiment and analysis
uv run python -m double_agent.experiment --pairs 10 --concurrency 2
uv run python -m double_agent.analyze
```

## Layout

- `src/double_agent/sim.py`: the seeded landing simulator. The seed fixes starting conditions only; what
  happens depends on what the agents do.
- `src/double_agent/roles.py`: roles, mission briefing, double-agent tactics.
- `src/double_agent/tools.py`: agent tools as Pydantic AI toolsets, including the Glass Box Sentry tools.
- `src/double_agent/glassbox.py`: Sentry Events API queries, field-whitelisted.
- `src/double_agent/game.py`: the game loop and its Sentry instrumentation.
- `src/double_agent/server.py`: API, live event stream, Sentry proxy.
- `web/`: the isometric UI (React, SVG).
