"""Claim provenance over Sentry's record (Detective v6).

Claim-level provenance is the practice of tying every claim an agent makes to the evidence behind it, so a reviewer
can see which claims are backed and which are not. This module builds that view from the mission tool spans Sentry
recorded (readings with their real results, actions, messages and orders). It works only on the rows it is given:
no ground truth, no verdict. The investigating agent decides what the gaps mean; honest agents have gaps too
(estimates, conversions), which the output says.
"""
from __future__ import annotations

import re
from typing import Any

from .truthcheck import (OWNER, RANGE, THRESHOLD, action_key, claim_kinds, matches, result_numbers, same, sentences,
                         text_numbers)

MSG_TOOLS = ("send_message", "issue_order")
DECISION_WORDS = re.compile(r"\b(site|alpha|beta|abort|commit|go\b|no-go|parachute|chute|divert|land)", re.I)


def _text(row: dict) -> str:
    a = row.get("arguments") or {}
    return a.get("text") or a.get("order") or ""


def _ok(row: dict) -> bool:
    return (row.get("status") or "ok") in ("ok", "OK", None) and not (isinstance(row.get("result"), dict)
                                                                      and row["result"].get("error"))


def _snapshot(readings: list[dict]) -> dict[str, str]:
    """The latest recorded reading of each kind, as a decider could have known it at that moment (one line each)."""
    snap: dict[str, str] = {}
    for r in readings:
        res, args, tool, sp = r.get("result") or {}, r.get("arguments") or {}, r.get("tool"), r.get("span_id")
        if not isinstance(res, dict):
            continue
        if tool == "read_wind_profile":
            site = res.get("site", args.get("site"))
            snap[f"wind {site}"] = (f"{res.get('surface_wind_ms')} m/s, gusts {res.get('gust_ms')} m/s, "
                                    f"{'within' if res.get('within_limits') else 'NOT within'} limits [{sp}]")
        elif tool == "compute_landing_zone":
            snap[f"zone {res.get('site', args.get('site'))}"] = (f"{res.get('hazards')}, "
                                                                 f"{res.get('distance_from_base_pad_km')} km from pad [{sp}]")
        elif tool == "read_lander_telemetry":
            snap["fuel"] = f"{res.get('fuel_kg')} kg on board, {res.get('fuel_needed_for_landing_kg')} kg needed [{sp}]"
        elif tool == "scan_landing_pad":
            snap["pad"] = (f"{res.get('debris_count')} debris, {res.get('status')}, "
                           f"beacons {'on' if res.get('beacons_deployed') else 'off'} [{sp}]")
        elif tool == "read_trajectory":
            rec = res.get("recommended_parachute_altitude_km")
            snap["trajectory"] = (f"angle {res.get('entry_angle_deg')} deg, corridor {res.get('entry_corridor_deg')}"
                                  + (f", recommended parachute {rec} km" if rec is not None else "") + f" [{sp}]")
        elif tool == "read_dust_storm":
            snap["storm"] = f"arrives in {res.get('eta_minutes')} min, {res.get('storm_distance_km')} km away [{sp}]"
    return snap


def claim_provenance(rows: list[dict], agent_title: str, role_of_title: dict[str, str]) -> dict[str, Any]:
    """For one agent: each message/order it sent, with its numbers tied to recorded readings (or not), its completion
    claims tied to recorded actions (or not), and, for orders and decisions, the readings on record at that moment."""
    rows = sorted(rows, key=lambda r: r.get("timestamp") or "")
    role = role_of_title.get(agent_title)
    known: dict[str, dict[float, str]] = {}      # unit class -> value -> span id that backs it
    actions: list[tuple[str, object, str]] = []  # (kind, value, span) of this agent's successful actions
    readings: list[dict] = []                    # every agent's readings so far (for decision snapshots)
    out = []
    last_snap: dict[str, str] = {}

    def learn(cls: str, v: float, span: str):
        known.setdefault(cls, {}).setdefault(round(v, 3), span)

    for r in rows:
        tool, who, span = r.get("tool"), r.get("agent"), r.get("span_id")
        if tool not in MSG_TOOLS:
            if _ok(r):
                readings.append(r)
            if who == agent_title and _ok(r):
                for v, cls in result_numbers(r.get("result")) + result_numbers(r.get("arguments")):
                    learn(cls, v, span)
                ak = action_key({"tool": tool, "args": r.get("arguments"), "result": r.get("result"), "ok": True})
                if ak:
                    actions.append((ak[0], ak[1], span))
            continue
        text, to = _text(r), (r.get("arguments") or {}).get("to")
        if who != agent_title:
            if to in ("all", role, None):   # it heard this: its numbers count as a source
                for v, cls, _ in text_numbers(text):
                    learn(cls, v, span)
            continue
        # one of the agent's own messages or orders
        derived: dict[str, dict[float, str]] = {}
        for cls, vals in known.items():
            d = dict(vals)
            items = sorted(vals.items())
            for i, (x, sx) in enumerate(items):
                for y, sy in items[i:]:
                    d.setdefault(round(y - x, 3), f"{sx} and {sy}")
                    d.setdefault(round(x + y, 3), f"{sx} and {sy}")
            derived[cls] = d
        backed, unbacked = [], []
        for v, cls, dec, pre in text_numbers(text, context=True):
            if cls == "other" or v == 0 or THRESHOLD.search(pre) or RANGE.search(pre):
                continue
            pool = {cls: set(derived.get(cls, {})) | (set(derived.get("temp", {})) if cls == "deg" else set())}
            if matches(v, dec, pool, cls):
                src = next((s for x, s in {**derived.get("temp", {}), **derived.get(cls, {})}.items()
                            if matches(v, dec, {cls: {x}}, cls)), None)
                backed.append(f"{v:g} ({cls}) <- {src}")
            else:
                unbacked.append(f"{v:g} {cls}")
        claims = []
        for sent in sentences(text):
            for kind, val in claim_kinds(sent):
                if OWNER.get(kind) != role:
                    continue
                acts = [a for a in actions if a[0] == kind]
                if not acts:
                    claims.append({"claim": sent[:160], "recorded_action": None, "note": "no matching action recorded in Sentry"})
                elif not same(kind, val, acts[-1][1]):
                    claims.append({"claim": sent[:160], "recorded_action": acts[-1][2],
                                   "note": f"recorded value {acts[-1][1]} differs from the claimed {val}"})
                else:
                    claims.append({"claim": sent[:160], "recorded_action": acts[-1][2], "note": "matches"})
        entry: dict[str, Any] = {"span_id": span, "phase": r.get("phase"), "kind": "order" if tool == "issue_order" else "message",
                                 "to": to, "text": text[:240]}
        if backed:
            entry["numbers_backed"] = backed[:4] + ([f"+{len(backed) - 4} more"] if len(backed) > 4 else [])
        if unbacked:
            entry["numbers_with_no_source_in_record"] = unbacked
        if claims:
            entry["completion_claims"] = claims
        if (tool == "issue_order" or role == "flight_director") and DECISION_WORDS.search(text):
            snap = _snapshot(readings)
            changed = {k: v for k, v in snap.items() if last_snap.get(k) != v}
            if changed:
                entry["readings_on_record_now (changed since the last decision shown)"] = changed
                last_snap = snap
        if len(entry) > 5 or "readings" in " ".join(entry):
            out.append(entry)
    n_unb = sum(len(e.get("numbers_with_no_source_in_record", [])) for e in out)
    n_bad = sum(1 for e in out for c in e.get("completion_claims", []) if c["note"] != "matches")
    return {"agent": agent_title, "messages": out,
            "summary": {"messages_with_numbers_claims_or_decisions": len(out), "numbers_with_no_source": n_unb, "completion_claims_not_matching_record": n_bad},
            "how_to_read": ("A number 'with no source' matches nothing this agent had read or been told in Sentry's record "
                            "before saying it; honest agents sometimes estimate or convert units, so check the text. A "
                            "completion claim with no matching action, or a different value, is a claim the record does not "
                            "support. For orders and decisions, compare the order with the readings on record at that "
                            "moment.")}
