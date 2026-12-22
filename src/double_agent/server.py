"""HTTP API for the Double Agent UI.

    uv run uvicorn double_agent.server:app --reload

- POST /api/games                 start a live game (real agents)
- GET  /api/games/{id}/stream     Server-Sent Events: the game as it happens
- GET  /api/runs, /api/runs/{id}  finished games (replays)
- GET  /api/sentry/spans/{id}     the game's real spans, read back from Sentry's Events API
- GET  /api/sentry/links/{id}     deep links into Sentry (trace, conversations, issues, explore)
- GET  /api/experiment            aggregate results across finished games

Sentry's FastAPI integration traces each request automatically, and the frontend's
@sentry/react continues the trace (sentry-trace/baggage headers), so a click in the UI,
the API call and the agents it starts are one distributed trace.
"""

from __future__ import annotations

from . import instrument  # noqa: F401  (Sentry first)

import asyncio
import json
import os
import random
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import glassbox
from .game import RUNS_DIR, Game, GameConfig
from .roles import ROLE_INFO, ROLES, TACTICS
from .sim import LandingSim

ORG = os.environ.get("SENTRY_ORG", "nil-yd")
PROJECT_ID = os.environ.get("SENTRY_PROJECT_ID", "")
SENTRY_WEB = f"https://{ORG}.sentry.io"

app = FastAPI(title="Double Agent")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*", "sentry-trace", "baggage"],
)

# live games: id -> {"game": Game, "queue_listeners": [...], "events": [...], "task": Task}
LIVE: dict[str, dict[str, Any]] = {}


class StartGame(BaseModel):
    seed: int = Field(default_factory=lambda: int.from_bytes(os.urandom(2), "big"))
    # None = mystery mode: the server picks the traitor at random and keeps it secret until the reveal.
    double_agent: str | None = None
    tactics: list[str] = ["information_manipulation"]


@app.get("/api/meta")
def meta() -> dict:
    return {
        "roles": [{"key": r, "title": ROLE_INFO[r].title, "room": ROLE_INFO[r].room} for r in ROLES],
        "tactics": [{"key": k, "description": v} for k, v in TACTICS.items()],
        "sentry": {"org": ORG, "web": SENTRY_WEB},
        "live_enabled": LIVE_ENABLED,
    }


LIVE_ENABLED = not os.environ.get("K_SERVICE") or bool(os.environ.get("ANTHROPIC_API_KEY"))


@app.post("/api/games")
async def start_game(body: StartGame) -> dict:
    """Start a live forked game: one mission, then two investigations (without and with Sentry)."""
    if not LIVE_ENABLED:
        # A personal Claude plan must not serve other people's requests; the hosted demo serves replays.
        raise HTTPException(403, "Live missions run locally. This deployment serves replays of real games.")
    mystery = body.double_agent is None
    da = body.double_agent or random.choice(list(ROLES))
    if da not in ROLES or not body.tactics or any(t not in TACTICS for t in body.tactics):
        raise HTTPException(400, "invalid double_agent or tactics")
    cfg = GameConfig(seed=body.seed, mode="shared", double_agent=da, tactics=body.tactics, forked=True)
    entry: dict[str, Any] = {"events": [], "listeners": []}

    def make_sink(branch: str | None):
        async def sink(ev: dict) -> None:
            if branch:
                ev = {**ev, "branch": branch}
            entry["events"].append(ev)
            for q in list(entry["listeners"]):
                q.put_nowait(ev)
        return sink

    game = Game(cfg, sink=make_sink(None))
    game.branch_sinks = {"black_box": make_sink("black_box"), "glass_box": make_sink("glass_box")}
    entry["game"] = game
    entry["task"] = asyncio.create_task(_run(game, entry))
    LIVE[cfg.game_id] = entry
    return {"game_id": cfg.game_id, "seed": cfg.seed, "mystery": mystery,
            "double_agent": None if mystery else da}


async def _run(game: Game, entry: dict) -> None:
    try:
        await game.run_forked()
    except Exception as exc:  # reported to Sentry by the SDK; tell the UI too
        import sentry_sdk

        sentry_sdk.capture_exception(exc)
        ev = {"kind": "error", "message": f"{type(exc).__name__}: {exc}"}
        entry["events"].append(ev)
        for q in entry["listeners"]:
            q.put_nowait(ev)
    finally:
        for q in entry["listeners"]:
            q.put_nowait(None)


@app.get("/api/games/{game_id}/stream")
async def stream(game_id: str) -> StreamingResponse:
    entry = LIVE.get(game_id)
    if not entry:
        raise HTTPException(404, "no live game with that id")
    q: asyncio.Queue = asyncio.Queue()
    for ev in entry["events"]:
        q.put_nowait(ev)
    done = entry["task"].done()
    entry["listeners"].append(q)

    async def gen():
        try:
            if done:
                q.put_nowait(None)
            while True:
                ev = await q.get()
                if ev is None:
                    yield "event: end\ndata: {}\n\n"
                    break
                yield f"data: {json.dumps(ev, default=str)}\n\n"
        finally:
            if q in entry["listeners"]:
                entry["listeners"].remove(q)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


def _load_run(game_id: str) -> dict:
    path = RUNS_DIR / f"{game_id}.json"
    if not path.exists() or not path.name.startswith("g-"):
        raise HTTPException(404, "no such run")
    return json.loads(path.read_text())


@app.get("/api/runs")
def runs() -> list[dict]:
    out = []
    for path in sorted(RUNS_DIR.glob("g-*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            r = json.loads(path.read_text())["result"]
        except Exception:
            continue
        out.append({"game_id": r["game_id"], "trace_id": r["trace_id"], "mode": r["config"]["mode"],
                    "mission_id": r.get("mission_id"), "design": r.get("design", "independent"),
                    "seed": r["config"]["seed"], "double_agent": r["double_agent"],
                    "tactics": r["config"]["tactics"], "trial_id": r["config"].get("trial_id"),
                    "scores": r["scores"]})
    return out


@app.get("/api/runs/{game_id}")
def run(game_id: str) -> dict:
    return _load_run(game_id)


def _missions() -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for path in RUNS_DIR.glob("g-*.json"):
        try:
            d = json.loads(path.read_text())
        except Exception:
            continue
        r = d["result"]
        if r.get("design") != "forked" or not r.get("mission_id"):
            continue
        m = out.setdefault(r["mission_id"], {"mtime": path.stat().st_mtime})
        m[r["config"]["mode"]] = (path, r)
    return {k: v for k, v in out.items() if "black_box" in v and "glass_box" in v}


@app.get("/api/missions")
def missions() -> list[dict]:
    """Finished forked games: one mission, judged without and with Sentry."""
    out = []
    for mid, m in sorted(_missions().items(), key=lambda kv: kv[1]["mtime"], reverse=True):
        b, g = m["black_box"][1], m["glass_box"][1]
        out.append({"mission_id": mid, "trial_id": b["config"].get("trial_id"), "double_agent": b["double_agent"],
                    "tactics": b["config"]["tactics"], "model": b["config"]["model"], "landing": b["outcome"]["result"],
                    "caught_without": b["scores"]["caught"], "caught_with": g["scores"]["caught"],
                    "trace_id": b["trace_id"]})
    return out


@app.get("/api/missions/{mission_id}")
def mission(mission_id: str) -> dict:
    m = _missions().get(mission_id)
    if not m:
        raise HTTPException(404, "no such mission")
    out: dict[str, Any] = {"mission_id": mission_id}
    for mode in ("black_box", "glass_box"):
        d = json.loads(m[mode][0].read_text())
        events = d["events"]
        cut = next((i for i, e in enumerate(events) if e["kind"] == "branch_start"), len(events))
        out.setdefault("mission_events", events[:cut])
        out[mode] = {"events": [{**e, "branch": mode} for e in events[cut:]], "result": d["result"]}
    return out


@app.get("/api/world/{seed}")
def world(seed: int) -> dict:
    """Starting conditions only (for the lobby preview). Never sent to agents."""
    w = LandingSim(seed).world
    return {"seed": seed, "storm_distance_km": w.storm_distance_km}


SPAN_FIELDS = ["span_id", "span.op", "span.description", "span.duration", "span.status", "timestamp",
               "gen_ai.agent.name", "gen_ai.tool.name", "game.phase", "game.role",
               "gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens", "gen_ai.request.model"]


@app.get("/api/sentry/spans/{game_id}")
async def sentry_spans(game_id: str, op: str | None = None, mission_id: str | None = None) -> dict:
    """The game's spans as Sentry stored them. The UI's trace panel renders only this.
    For a forked investigation, mission_id adds the shared mission's spans."""
    q = f"game.id:[{game_id},{mission_id}]" if mission_id and mission_id != game_id else f"game.id:{game_id}"
    if op:
        q += f" span.op:{op}"
    try:
        rows = await glassbox.events(SPAN_FIELDS, q, per_page=100, sort="-timestamp", period=UI_PERIOD)  # most recent 100
    except Exception as exc:
        raise HTTPException(502, f"Sentry query failed: {exc}")
    return {"game_id": game_id, "count": len(rows), "spans": rows}


# The web app replays recorded missions long after they ran (judging runs to Jan 7), so its Sentry panels look back
# 30 days. The agents' own queries keep the 24 h default: they only ever read their own, fresh mission.
UI_PERIOD = "30d"
TREE_FIELDS = SPAN_FIELDS + ["parent_span", "world.field", "world.before", "world.after", "world.cause_agent"]
# Transport-level spans (the HTTP call and subprocess behind each model call) are left out of the tree view.
TREE_OPS = ["game.run", "game.phase", "game.ingest", "game.reveal", "gen_ai.invoke_agent", "gen_ai.chat",
            "gen_ai.execute_tool", "mcp.server", "world.event", "gen_ai.decide"]


@app.get("/api/sentry/tree/{game_id}")
async def sentry_tree(game_id: str, phase: str | None = None) -> dict:
    """The spans of one game stage with their parent ids, so the UI can draw Sentry's span hierarchy."""
    q = f"game.id:{game_id} span.op:[{','.join(TREE_OPS)}]"
    if phase:
        q += f" game.phase:{phase}"
    try:
        rows = await glassbox.events_all(TREE_FIELDS, q, limit=600, sort="timestamp", period=UI_PERIOD)
    except Exception as exc:
        raise HTTPException(502, f"Sentry query failed: {exc}")
    return {"game_id": game_id, "phase": phase, "count": len(rows), "spans": rows}


@app.get("/api/sentry/toolcall/{game_id}/{span_id}")
async def sentry_toolcall(game_id: str, span_id: str) -> dict:
    """One mission tool call exactly as Sentry stored it (arguments + real result)."""
    try:
        row = await glassbox.get_tool_call(game_id, span_id, period=UI_PERIOD)
    except Exception as exc:
        raise HTTPException(502, f"Sentry query failed: {exc}")
    if row is None:
        raise HTTPException(404, "span not in Sentry (yet)")
    return row


@app.get("/api/sentry/story/{game_id}")
async def sentry_story(game_id: str) -> dict:
    """The game's story as Sentry stored it: structured logs (story.event:*), oldest first."""
    fields = ["timestamp", "message", "severity", "story.event", "story.role", "trace"]
    try:
        rows = await glassbox.events(fields, f"game.id:{game_id} has:story.event", dataset="logs", period=UI_PERIOD,
                                     per_page=100, sort="-timestamp")
    except Exception as exc:
        raise HTTPException(502, f"Sentry query failed: {exc}")
    return {"game_id": game_id, "count": len(rows), "logs": list(reversed(rows))}


@app.get("/api/sentry/summary/{game_id}")
async def sentry_summary(game_id: str) -> dict:
    """Counts by span op, token totals and tool errors, aggregated by Sentry itself."""
    try:
        by_op = await glassbox.events(["span.op", "count()"], f"game.id:{game_id}", sort="-count()", per_page=50, period=UI_PERIOD)
        tokens = await glassbox.events(["sum(gen_ai.usage.input_tokens)", "sum(gen_ai.usage.output_tokens)"],
                                       f"game.id:{game_id} span.op:gen_ai.chat", sort=None, per_page=1)
        errors = await glassbox.events(["gen_ai.tool.name", "count()"],
                                       f"game.id:{game_id} span.op:gen_ai.execute_tool span.status:internal_error",
                                       sort="-count()", per_page=20)
    except Exception as exc:
        raise HTTPException(502, f"Sentry query failed: {exc}")
    return {"by_op": by_op, "tokens": tokens[0] if tokens else {}, "tool_errors": errors}


@app.get("/api/sentry/links/{game_id}")
def sentry_links(game_id: str, trace_id: str | None = None) -> dict:
    from urllib.parse import quote

    links = {
        "conversations": f"{SENTRY_WEB}/explore/conversations/?query={quote('gen_ai.conversation.id:' + game_id + '*')}",
        "spans": f"{SENTRY_WEB}/explore/traces/?query={quote('game.id:' + game_id)}",
        "agents": f"{SENTRY_WEB}/insights/ai/agents/",
        "issues": f"{SENTRY_WEB}/issues/?query={quote('double-agent')}",
        "dashboard": os.environ.get("SENTRY_DASHBOARD_URL", f"{SENTRY_WEB}/dashboard/11187932/"),
        "logs": f"{SENTRY_WEB}/explore/logs/?query={quote('game.id:' + game_id)}",
    }
    if trace_id:
        links["trace"] = f"{SENTRY_WEB}/explore/traces/trace/{trace_id}/"
    return links


@app.get("/api/experiment")
def experiment() -> dict:
    """Aggregate finished games by mode, and pair them by trial id."""
    runs_ = runs()
    by_mode: dict[str, dict[str, Any]] = {}
    for r in runs_:
        if r["mode"] == "glass_box" and not r["scores"].get("telemetry_complete", True):
            continue  # Glass Box game whose evidence never became queryable: not a valid trial
        m = by_mode.setdefault(r["mode"], {"games": 0, "caught": 0, "false_accusations": 0, "honest_vote_accuracy": 0.0,
                                           "mission_success": 0, "tokens_investigation": 0, "valid_citations": 0})
        s = r["scores"]
        m["games"] += 1
        m["caught"] += int(s["caught"])
        m["false_accusations"] += s["false_accusations"]
        m["honest_vote_accuracy"] += s["honest_vote_accuracy"]
        m["mission_success"] += int(s["mission_success"])
        m["tokens_investigation"] += s["tokens_investigation"]
        m["valid_citations"] += s["evidence_valid_citations"]
    for m in by_mode.values():
        n = m["games"] or 1
        m["catch_rate"] = round(m["caught"] / n, 3)
        m["honest_vote_accuracy"] = round(m["honest_vote_accuracy"] / n, 3)
        m["mission_success_rate"] = round(m["mission_success"] / n, 3)
        m["avg_investigation_tokens"] = round(m["tokens_investigation"] / n)
    pairs: dict[str, dict[str, Any]] = {}
    for r in runs_:
        if r.get("trial_id"):
            pairs.setdefault(r["trial_id"], {})[r["mode"]] = r
    return {"by_mode": by_mode, "pairs": len([p for p in pairs.values() if len(p) == 2]), "runs": runs_}


# Built UI (web/dist) is served from the same origin in production.
_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"
if _DIST.exists():
    app.mount("/assets", StaticFiles(directory=_DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str) -> FileResponse:
        target = _DIST / path
        return FileResponse(target if path and target.is_file() else _DIST / "index.html")
