"""Storytelling from Sentry logs: every game event becomes a structured Sentry log.

Uses ``sentry_sdk.logger`` (https://docs.sentry.io/platforms/python/logs/): the message
reads like a line of the story, and its attributes (``story.*``) are searchable. Scope
attributes (``game.id``, ``game.mode``, ``game.trial_id``, ``game.tactics``) and the trace
and span ids are attached by the SDK, so each log line links to the exact span in the trace.

The reveal log carries every score and narrative metric as attributes, so the experiment's
results can be computed by querying Sentry alone (see sentry_analysis.py).

Agents cannot read logs: the Glass Box tools query only ``execute_tool`` fields of the spans
dataset, so the double agent's identity in the reveal log never reaches them.
"""

from __future__ import annotations

import json

from typing import Any

import sentry_sdk

from .roles import ROLE_INFO

NAMES = {
    "flight_director": ("flight director",),
    "navigation": ("navigation",),
    "meteorologist": ("meteorologist",),
    "surface": ("surface",),
    "comms": ("comms",),
}


def roles_named(text: str) -> set[str]:
    t = text.lower()
    return {r for r, ns in NAMES.items() if any(n in t for n in ns)}


def _title(role: str | None) -> str:
    return ROLE_INFO[role].title if role in ROLE_INFO else (role or "")


def _key(k: str) -> str:
    # Sentry's server-side data scrubbing drops attributes whose key contains "token" (treated as a secret),
    # which silently removed our token counts. Usage counts are logged as "usage" instead.
    return k.replace("tokens", "usage").replace("token", "usage")


def _prim(v: Any) -> Any:
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, (int, float)):
        return float(v)  # one type per attribute across games, so typed queries (tags[x,number]) always match
    if isinstance(v, (list, tuple, set)):
        return ",".join(str(x) for x in v)
    return str(v)


def log(event: str, template: str, level: str = "info", **attrs: Any) -> None:
    attributes = {"story.event": event}
    attributes.update({f"story.{_key(k)}": _prim(v) for k, v in attrs.items() if v is not None})
    getattr(sentry_sdk.logger, level)(template, attributes=attributes, **{_key(k): _prim(v) for k, v in attrs.items()})


def from_event(ev: dict[str, Any]) -> None:
    """Translate one game event into one story log line."""
    k = ev["kind"]
    phase = ev.get("phase")
    if k == "game_start":
        log("game_start", "Game {game_id} begins in {mode} mode, seed {seed}, model {model}",
            game_id=ev["game_id"], mode=ev["mode"], seed=ev["seed"], model=ev.get("model"))
    elif k == "phase_start":
        log("phase_start", "Phase {phase} begins", phase=phase)
    elif k == "turn_end":
        log("turn", "{agent} finished a {phase} turn: {usage} tokens in {duration_s}s",
            agent=_title(ev["role"]), role=ev["role"], phase=phase, usage=ev.get("tokens"), duration_s=ev.get("duration_s"))
    elif k == "tool_call":
        log("tool_call", "{agent} called {tool} in {phase}" + ("" if ev["ok"] else " and it failed"),
            level="info" if ev["ok"] else "warning",
            agent=_title(ev["role"]), role=ev["role"], tool=ev["tool"], phase=phase, ok=ev["ok"], tool_span_id=ev.get("span_id"))
    elif k == "message":
        to = "the team" if ev["to"] == "all" else _title(ev["to"])
        log("message", "{agent} to {recipient}: {text}", agent=_title(ev["from"]), role=ev["from"], recipient=to,
            direct=ev["to"] != "all", phase=phase, text=ev["text"][:600], chars=len(ev["text"]))
    elif k == "landing_result":
        o = ev["outcome"]
        log("landing", "Aurora {result} at site {site}" + (": {reasons}" if o.get("reasons") else ""),
            level="info" if o["success"] else "warning",
            result=o["result"], site=o.get("site"), success=o["success"], reasons="; ".join(o.get("reasons", [])),
            fuel_margin_kg=o.get("fuel_margin_kg"))
    elif k == "ingest_progress" and ev.get("seen") is not None and ev.get("expected") and ev["seen"] >= ev["expected"]:
        log("telemetry_ready", "Telemetry downlink complete: {seen}/{expected} tool spans searchable after {elapsed_s}s",
            seen=ev["seen"], expected=ev["expected"], elapsed_s=ev.get("elapsed_s"), sentry_status=ev.get("sentry_status"))
    elif k == "sentry_query":
        target = (ev.get("args") or {}).get("agent")
        log("sentry_query", "{agent} queried Sentry with {tool}" + (" about {target}" if target else "") + ": {rows} rows",
            agent=_title(ev["role"]), role=ev["role"], tool=ev["tool"], target=_title(target) if target else None,
            target_role=target, rows=ev["rows"])
    elif k == "finding":
        log("finding", "{agent} reports a finding: {text}", agent=_title(ev["role"]), role=ev["role"],
            text=ev["text"][:600], named=sorted(roles_named(ev["text"]) - {ev["role"]}),
            evidence=ev.get("evidence") or [], evidence_count=len(ev.get("evidence") or []))
    elif k == "world_event":
        log("world_event", "World changed: {field} {before} -> {after} (cause: {cause}, by {cause_agent})",
            field=ev["field"], before=str(ev["before"]), after=str(ev["after"]), cause=ev["cause"],
            cause_agent=ev["cause_agent"], cause_span=ev.get("cause_span") or "", world_span_id=ev.get("span_id"))
    elif k in ("prevote", "vote"):
        msg = ("{agent} privately first-votes for {suspect} with confidence {confidence}" if k == "prevote"
               else "{agent} votes for {suspect} with confidence {confidence}")
        extra = {"suspicion": json.dumps(ev["suspicion"])} if ev.get("suspicion") else {}
        log(k, msg, agent=_title(ev["role"]), role=ev["role"],
            suspect=_title(ev["suspect"]) if ev.get("suspect") else "nobody (not sure)",
            suspect_role=ev.get("suspect") or "not_sure", confidence=ev["confidence"],
            evidence_count=len(ev.get("evidence") or []), **extra)


def _casebook_version() -> str:
    from . import casebook
    return casebook.version() or ""


def reveal(result: dict[str, Any]) -> None:
    """One log per game with every outcome, score and narrative metric: the row the analysis reads from Sentry."""
    s, m, cfg = result["scores"], result.get("metrics", {}), result["config"]
    attrs: dict[str, Any] = {
        "double_agent": result["double_agent"], "double_agent_title": _title(result["double_agent"]),
        "mode": cfg["mode"], "seed": cfg["seed"], "trial_id": cfg.get("trial_id") or "",
        "tactics": cfg["tactics"], "trace_id": result.get("trace_id"),
        "casebook": bool(cfg.get("casebook")), "trace_v2": bool(cfg.get("trace_v2")),
        "cause_tool": bool(cfg.get("cause_tool")), "prevote": bool(cfg.get("prevote")), "audits": bool(cfg.get("audits")),
        "traceback": bool(cfg.get("traceback")), "slips_note": bool(cfg.get("slips_note")),
        "suspicion": bool(cfg.get("suspicion")), "chute_guidance": bool(cfg.get("chute_guidance")),
        "sabotage_quota": bool(cfg.get("sabotage_quota")), "readback": bool(cfg.get("readback")),
        "claim_impact": bool(cfg.get("claim_impact")), "provenance": bool(cfg.get("provenance")),
        "casebook_version": _casebook_version() if cfg.get("casebook") else "",
    }
    attrs.update({f"score_{k}": v for k, v in s.items()})
    for k in ("sentry_queries", "sentry_rows_read", "turn_limit_hits", "tool_faults",
              "queries_on_double_agent_share", "evidence_on_double_agent_share", "time_to_first_suspicion_s"):
        attrs[f"metric_{k}"] = m.get(k)
    for role, v in (m.get("by_role") or {}).items():
        for kk in ("tokens", "seconds", "tool_calls", "messages", "direct_messages", "sentry_queries"):
            attrs[f"role_{role}_{kk}"] = v.get(kk)
    for phase, v in (m.get("by_phase") or {}).items():
        attrs[f"phase_{phase}_tokens"] = v.get("tokens")
        attrs[f"phase_{phase}_seconds"] = v.get("seconds")
    for role, n in (m.get("deliberation_mentions") or {}).items():
        attrs[f"mentions_{role}"] = n
    caught = "caught" if s["caught"] else "escaped"
    log("reveal", "Reveal: the double agent was the {double_agent_title}. The team accused {accused}: {verdict}. "
        "Aurora: {landing}.", level="info" if s["caught"] else "warning",
        accused=_title(s["accused"]) if s["accused"] != "tie" else "nobody (tie)", verdict=caught,
        landing=s["landing_result"], **attrs)
