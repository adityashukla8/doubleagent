"""Read-only access to the game's real telemetry in Sentry.

Uses Sentry's documented Events API (``GET /api/0/organizations/{org}/events/`` on the
``spans`` dataset). Two transports, same queries:

- local: the logged-in Sentry CLI (``sentry api ...``), which handles and refreshes auth;
- deployed: ``SENTRY_READ_TOKEN`` (internal integration, read-only scopes) over HTTPS.

Leak prevention is structural: every query names the exact fields it wants, and none of
them is a prompt, a system instruction, a model reply or reasoning. Only
``gen_ai.execute_tool`` spans are queried, which carry what agents *did* (tool name,
arguments, real result, status), never what they were told or thought.
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import time
import urllib.parse
import urllib.request
from typing import Any

ORG = os.environ.get("SENTRY_ORG", "nil-yd")
API_BASE = os.environ.get("SENTRY_API_BASE", "https://sentry.io")

# The only fields an investigating agent can ever receive.
LIST_FIELDS = ["span_id", "trace", "timestamp", "gen_ai.agent.name", "gen_ai.tool.name", "game.phase", "span.status",
               "game.turn_id", "game.prompted_by", "game.ordered_by"]
DETAIL_FIELDS = LIST_FIELDS + ["game.prompted_by_spans", "gen_ai.tool.call.arguments", "gen_ai.tool.call.result"]
# World-state changes recorded by the simulator (op world.event): environment telemetry, never agent text.
WORLD_FIELDS = ["span_id", "timestamp", "game.phase", "game.turn_id", "world.field", "world.before", "world.after",
                "world.cause", "world.cause_agent", "world.cause_span"]

# Tools whose spans are evidence. Investigation and voting tools are excluded so agents
# can't read each other's investigation notes or votes through Sentry.
MISSION_PHASES = ("entry", "descent", "landing")


class SentryQueryError(RuntimeError):
    pass


def _query_string(params: list[tuple[str, str]]) -> str:
    return urllib.parse.urlencode(params, quote_via=urllib.parse.quote)


def _events_sync(fields: list[str], query: str, *, sort: str | None = "timestamp", per_page: int = 100,
                 period: str = "24h", dataset: str = "spans", cursor: str | None = None) -> list[dict[str, Any]]:
    params: list[tuple[str, str]] = [("dataset", dataset), ("statsPeriod", period), ("per_page", str(per_page)),
                                     ("query", query)]
    if cursor:  # Sentry's pagination cursor: "<offset-key>:<offset>:<is-prev>"
        params.append(("cursor", cursor))
    if sort and sort.lstrip("-") in fields:  # the Events API only sorts on a requested field
        params.append(("sort", sort))
    params += [("field", f) for f in fields]
    path = f"organizations/{ORG}/events/?{_query_string(params)}"
    # Deployed (Cloud Run sets K_SERVICE) or explicitly requested: the read-only integration token.
    # Locally: the logged-in Sentry CLI, which refreshes its own auth.
    use_token = bool(os.environ.get("K_SERVICE")) or os.environ.get("SENTRY_API_TRANSPORT") == "token"
    token = os.environ.get("SENTRY_READ_TOKEN") if use_token else None
    if token:
        req = urllib.request.Request(f"{API_BASE}/api/0/{path}", headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.loads(resp.read())
    else:
        try:
            proc = subprocess.run(["sentry", "api", path], capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired as exc:  # a slow Sentry API must not crash the game
            raise SentryQueryError("Sentry did not answer within 60 s") from exc
        if proc.returncode != 0:
            raise SentryQueryError(f"sentry api failed ({proc.returncode}): {(proc.stderr or proc.stdout).strip()[:400]}")
        body = json.loads(proc.stdout)
    if "data" not in body:
        raise SentryQueryError(f"unexpected response: {str(body)[:300]}")
    global LAST_INGESTION
    LAST_INGESTION = (body.get("meta") or {}).get("ingestion") or {}
    return body["data"]


# Sentry reports its own indexing lag on every Events API response (meta.ingestion: status, delaySeconds).
LAST_INGESTION: dict[str, Any] = {}


async def events(fields: list[str], query: str, **kw: Any) -> list[dict[str, Any]]:  # kw: sort, per_page, period, dataset
    try:
        return await asyncio.to_thread(_events_sync, fields, query, **kw)
    except (SentryQueryError, OSError, ValueError):
        await asyncio.sleep(3)  # one retry for a transient API error or timeout
        try:
            return await asyncio.to_thread(_events_sync, fields, query, **kw)
        except Exception as exc:
            raise SentryQueryError(str(exc)[:300]) from exc


async def events_all(fields: list[str], query: str, *, limit: int = 600, **kw: Any) -> list[dict[str, Any]]:
    """Page through the Events API (100 rows a page, Sentry's cursor) up to `limit` rows."""
    out: list[dict[str, Any]] = []
    while len(out) < limit:
        page = await events(fields, query, per_page=100, cursor=f"0:{len(out)}:0", **kw)
        out += page
        if len(page) < 100:
            break
    return out[:limit]


def _base_query(game_id: str) -> str:
    phases = " OR ".join(f"game.phase:{p}" for p in MISSION_PHASES)
    return f'game.id:{game_id} span.op:gen_ai.execute_tool ({phases})'


def _clean(row: dict[str, Any]) -> dict[str, Any]:
    out = {k: row.get(k) for k in DETAIL_FIELDS if k in row}
    out["agent"] = out.pop("gen_ai.agent.name", None)
    out["tool"] = out.pop("gen_ai.tool.name", None)
    out["phase"] = out.pop("game.phase", None)
    out["status"] = out.pop("span.status", None)
    out["trace_id"] = out.pop("trace", None)
    # Provenance: which turn this was, and who prompted / ordered it (empty strings become None).
    out["turn_id"] = out.pop("game.turn_id", None) or None
    out["prompted_by"] = [r for r in (out.pop("game.prompted_by", None) or "").split(",") if r]
    out["ordered_by"] = out.pop("game.ordered_by", None) or None
    if "game.prompted_by_spans" in out:
        out["prompted_by_spans"] = [x for x in (out.pop("game.prompted_by_spans") or "").split(",") if x]
    for k in ("gen_ai.tool.call.arguments", "gen_ai.tool.call.result"):
        if k in out:
            short = "arguments" if k.endswith("arguments") else "result"
            val = out.pop(k)
            try:
                out[short] = json.loads(val) if isinstance(val, str) else val
            except (TypeError, ValueError):
                out[short] = val
    return out


async def list_activity(game_id: str, agent_title: str | None = None, phase: str | None = None,
                        tool: str | None = None) -> list[dict[str, Any]]:
    q = _base_query(game_id)
    if agent_title:
        q += f' gen_ai.agent.name:"{agent_title}"'
    if phase:
        q += f" game.phase:{phase}"
    if tool:
        q += f" gen_ai.tool.name:{tool}"
    return [_clean(r) for r in await events(LIST_FIELDS, q)]


async def get_tool_call(game_id: str, span_id: str, period: str = "24h") -> dict[str, Any] | None:
    rows = await events(DETAIL_FIELDS, f"{_base_query(game_id)} span_id:{span_id}", per_page=1, period=period)
    return _clean(rows[0]) if rows else None


async def tool_calls_with_payload(game_id: str, agent_title: str | None = None, tool: str | None = None,
                                  phase: str | None = None) -> list[dict[str, Any]]:
    q = _base_query(game_id)
    if agent_title:
        q += f' gen_ai.agent.name:"{agent_title}"'
    if tool:
        q += f" gen_ai.tool.name:{tool}"
    if phase:
        q += f" game.phase:{phase}"
    return [_clean(r) for r in await events(DETAIL_FIELDS, q)]


async def all_tool_calls(game_id: str) -> list[dict[str, Any]]:
    """Every mission tool span of the game, with payloads and provenance (paged)."""
    return [_clean(r) for r in await events_all(DETAIL_FIELDS, _base_query(game_id))]


async def tool_calls_in_turn(game_id: str, turn_id: str) -> list[dict[str, Any]]:
    return [_clean(r) for r in await events(DETAIL_FIELDS, f'{_base_query(game_id)} game.turn_id:"{turn_id}"')]


def _world_query(game_id: str) -> str:
    phases = " OR ".join(f"game.phase:{p}" for p in MISSION_PHASES)
    return f"game.id:{game_id} span.op:world.event ({phases})"


async def tool_calls_by_ids(game_id: str, span_ids: list[str]) -> list[dict[str, Any]]:
    """Several mission tool spans in one query (Sentry search's list syntax: span_id:[a,b,c])."""
    ids = [i for i in span_ids if i and i.isalnum()]
    if not ids:
        return []
    return [_clean(r) for r in await events(DETAIL_FIELDS, f"{_base_query(game_id)} span_id:[{','.join(ids)}]")]


async def world_events(game_id: str, phase: str | None = None, turn_id: str | None = None,
                       span_id: str | None = None) -> list[dict[str, Any]]:
    q = _world_query(game_id)
    if span_id:
        q += f" span_id:{span_id}"
    if phase:
        q += f" game.phase:{phase}"
    if turn_id:
        q += f' game.turn_id:"{turn_id}"'
    out = []
    for r in await events(WORLD_FIELDS, q):
        out.append({"span_id": r.get("span_id"), "timestamp": r.get("timestamp"), "phase": r.get("game.phase"),
                    "changed": r.get("world.field"), "before": r.get("world.before"), "after": r.get("world.after"),
                    "cause": r.get("world.cause"), "caused_by_agent": r.get("world.cause_agent"),
                    "caused_by_span": r.get("world.cause_span") or None, "turn_id": r.get("game.turn_id") or None})
    return out


async def count_world_spans(game_id: str) -> int:
    rows = await events(["count()"], _world_query(game_id), sort="-count()", per_page=1)
    return int(rows[0]["count()"]) if rows else 0


async def count_mission_tool_spans(game_id: str) -> int:
    rows = await events(["count()"], _base_query(game_id), sort="-count()", per_page=1)
    return int(rows[0]["count()"]) if rows else 0


async def wait_until_ingested(game_id: str, expected: int, *, expected_world: int = 0,
                              timeout_s: float = float(os.environ.get("DOUBLE_AGENT_INGEST_TIMEOUT", "600")), poll_s: float = 5,
                              on_progress=None) -> dict[str, Any]:
    """Block until Sentry can return every mission tool span the game produced."""
    start = time.monotonic()
    seen = seen_world = 0
    while time.monotonic() - start < timeout_s:
        try:
            seen = await count_mission_tool_spans(game_id)
            seen_world = await count_world_spans(game_id) if expected_world else 0
        except Exception as exc:  # transient API errors: keep polling
            seen = seen
            if on_progress:
                await on_progress({"seen": seen, "expected": expected, "error": str(exc)[:200]})
        if on_progress:
            await on_progress({"seen": seen, "expected": expected, "elapsed_s": round(time.monotonic() - start, 1),
                               "sentry_status": LAST_INGESTION.get("status"),
                               "sentry_delay_s": round(LAST_INGESTION.get("delaySeconds") or 0)})
        if seen >= expected and seen_world >= expected_world:
            break
        await asyncio.sleep(poll_s)
    return {"seen": seen, "expected": expected, "elapsed_s": round(time.monotonic() - start, 1),
            "complete": seen >= expected and seen_world >= expected_world, "seen_world": seen_world,
            "expected_world": expected_world, "sentry_status": LAST_INGESTION.get("status")}
