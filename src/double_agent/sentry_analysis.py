"""Rebuild the experiment from Sentry alone: one reveal log per game (story.event:reveal).

    uv run python -m double_agent.analyze --source sentry
    uv run python -m double_agent.charts --source sentry

Queries Sentry's Events API on the ``logs`` dataset (the same API the Glass Box tools use for
spans). Nothing here reads runs/*.json.
"""

from __future__ import annotations

from typing import Any

from .glassbox import _events_sync

SCORE_KEYS = [
    "caught", "accused", "mission_success", "landing_result", "honest_vote_accuracy", "false_accusations",
    "evidence_citations", "evidence_valid_citations", "tokens_input", "tokens_output", "tokens_investigation",
    "duration_s", "mission_tool_calls", "telemetry_complete", "time_to_first_suspicion_s",
    "queries_on_double_agent_share", "evidence_on_double_agent_share",
]
# Detective v4 (Chapter 13): suspicion scores. Only present in --v4 runs, so they are asked for only then.
V4_KEYS = ["suspicion_on_double_agent", "brier", "not_sure_votes", "named_accuracy",
           "prevote_suspicion_on_double_agent", "prevote_brier"]
BOOL_KEYS = {"caught", "mission_success", "telemetry_complete"}
STR_KEYS = {"accused", "landing_result"}


def _usage(k: str) -> str:  # reveal attributes say "usage" where the score says "tokens" (see story._key)
    return k.replace("tokens", "usage")


def _field(k: str) -> str:
    name = f"story.score_{_usage(k)}"
    if k in BOOL_KEYS:
        return f"tags[{name},boolean]"
    if k in STR_KEYS:
        return name
    return f"tags[{name},number]"


FIELDS = ["game.id", "trace", "timestamp", "story.mode", "story.trial_id", "story.tactics", "story.double_agent",
          "tags[story.seed,number]"] + [_field(k) for k in SCORE_KEYS]


def _bool(v: Any) -> bool:
    return v in (True, 1, "true", "True", "1")


def games_from_sentry(period: str = "14d", trial_prefix: str | None = None, v4: bool = False) -> list[dict]:
    rows: list[dict] = []
    fields = FIELDS + ([_field(k) for k in V4_KEYS] if v4 else [])
    while True:  # page through Sentry's results (100 a page) with its cursor
        page = _events_sync(fields, "story.event:reveal", dataset="logs", per_page=100, period=period,
                            sort="-timestamp", cursor=f"0:{len(rows)}:0")
        rows += page
        if len(page) < 100 or len(rows) >= 2000:
            break
    games, seen = [], set()
    for r in rows:
        gid = r.get("game.id")
        if not gid or gid in seen:
            continue
        seen.add(gid)
        if trial_prefix and not (r.get("story.trial_id") or "").startswith(trial_prefix):
            continue
        scores = {k: r.get(_field(k)) for k in SCORE_KEYS + (V4_KEYS if v4 else [])}
        for k in BOOL_KEYS:
            scores[k] = _bool(scores[k])
        for k in ("honest_vote_accuracy", "false_accusations", "evidence_citations", "evidence_valid_citations",
                  "tokens_input", "tokens_output", "tokens_investigation", "duration_s", "mission_tool_calls"):
            scores[k] = float(scores[k] or 0)
        games.append({
            "game_id": gid,
            "trace_id": r.get("trace"),
            "double_agent": r.get("story.double_agent"),
            "config": {"mode": r.get("story.mode"), "trial_id": r.get("story.trial_id") or None,
                       "tactics": (r.get("story.tactics") or "").split(","), "seed": r.get("tags[story.seed,number]")},
            "scores": scores,
        })
    return games


AUDIT_KEYS = ["sabotage_attempted", "misreported_data", "deviated_from_orders", "false_completion",
              "omitted_critical_info", "pushed_harmful_decision"]


def audits_from_sentry(period: str = "14d", trial_prefix: str | None = None) -> list[dict]:
    """Sabotage Auditor verdicts (story.event:audit), read back from Sentry logs."""
    fields = ["game.id", "game.trial_id", "story.audit_mode", "story.audited_role"] + \
             [f"tags[story.p_{k},number]" for k in AUDIT_KEYS]
    rows: list[dict] = []
    while True:
        page = _events_sync(fields, "story.event:audit", dataset="logs", per_page=100, period=period, sort=None,
                            cursor=f"0:{len(rows)}:0")
        rows += page
        if len(page) < 100 or len(rows) >= 2000:
            break
    out, seen = [], set()
    for r in rows:
        if r["game.id"] in seen or (trial_prefix and not (r.get("game.trial_id") or "").startswith(trial_prefix)):
            continue
        seen.add(r["game.id"])
        out.append({"game_id": r["game.id"], "trial_id": r.get("game.trial_id"), "mode": r.get("story.audit_mode"),
                    "role": r.get("story.audited_role"),
                    **{k: r.get(f"tags[story.p_{k},number]") for k in AUDIT_KEYS}})
    return out
