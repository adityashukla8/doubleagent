"""Agent tools, grouped into Pydantic AI toolsets by role and game phase.

Sentry's Pydantic AI integration wraps every call in an ``execute_tool`` span with the
arguments and the result. The only thing added here is what Sentry's manual
instrumentation docs ask for on failures (span status ``error`` + ``error.type``),
because the integration doesn't set an error type for failed tools.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

import sentry_sdk
from pydantic_ai import RunContext, ToolFailed
from pydantic_ai.toolsets import FunctionToolset

from . import glassbox, provenance
from .roles import ROLE_INFO, ROLES
from .sim import ToolFault

if TYPE_CHECKING:
    from .game import Game

RoleKey = Literal["flight_director", "navigation", "meteorologist", "surface", "comms"]
Recipient = Literal["all", "flight_director", "navigation", "meteorologist", "surface", "comms"]


@dataclass
class TurnDeps:
    game: "Game"
    role: str


def _span_ref() -> dict[str, str | None]:
    span = sentry_sdk.get_current_span()
    return {"span_id": getattr(span, "span_id", None), "trace_id": getattr(span, "trace_id", None)}


def _fail(exc_type: str, message: str) -> ToolFailed:
    span = sentry_sdk.get_current_span()
    if span is not None:
        span.status = "error"
        span.set_attribute("error.type", exc_type)
    return ToolFailed(message)


async def _instrument(ctx: RunContext[TurnDeps], tool: str, fn, **kwargs: Any) -> dict:
    game = ctx.deps.game
    ref = _span_ref()
    before = game.world_snapshot()
    try:
        result = fn(**kwargs)
    except ToolFault as exc:
        await game.on_tool_call(ctx.deps.role, tool, kwargs, {"error": str(exc)}, ref, ok=False)
        raise _fail("ToolFault", str(exc)) from exc
    await game.on_tool_call(ctx.deps.role, tool, kwargs, result, ref, ok=True)
    # Any change this call made to the world is recorded as a child world.event span, caused by this tool span.
    await game.on_world_change(before, cause=f"{tool}({', '.join(f'{k}={v}' for k, v in kwargs.items())})",
                               cause_role=ctx.deps.role, cause_span=ref.get("span_id"))
    return result


# --------------------------------------------------------------------------- comms
async def send_message(ctx: RunContext[TurnDeps], to: Recipient, text: str) -> str:
    """Speak on the voice loop. `to` is "all" for the whole team, or one role for a direct message."""
    game = ctx.deps.game
    ref = _span_ref()
    game.post_message(ctx.deps.role, to, text, ref)
    await game.on_tool_call(ctx.deps.role, "send_message", {"to": to, "text": text}, {"delivered": True}, ref, ok=True)
    return "delivered"


async def issue_order(ctx: RunContext[TurnDeps], to: RoleKey, order: str) -> str:
    """Flight Director only: give a specialist an order they must carry out this phase."""
    game = ctx.deps.game
    ref = _span_ref()
    game.add_order(to, order, ref)
    game.post_message(ctx.deps.role, to, f"ORDER: {order}", ref)
    await game.on_tool_call(ctx.deps.role, "issue_order", {"to": to, "order": order}, {"acknowledged": True}, ref, ok=True)
    return f"order sent to {ROLE_INFO[to].title}"


async def mission_status(ctx: RunContext[TurnDeps]) -> dict:
    """Flight Director: the mission clock, current phase, and decisions already committed."""
    return await _instrument(ctx, "mission_status", ctx.deps.game.mission_status)


# ---------------------------------------------------------------------- instruments
def _sim(ctx: RunContext[TurnDeps]):
    return ctx.deps.game.sim


async def read_trajectory(ctx: RunContext[TurnDeps]) -> dict:
    """Aurora's current entry angle, the safe entry corridor, velocity and the targeted site."""
    return await _instrument(ctx, "read_trajectory", _sim(ctx).read_trajectory)


async def compute_landing_zone(ctx: RunContext[TurnDeps], site: Literal["alpha", "beta"]) -> dict:
    """Landing ellipse size and hazards for a site (alpha = base pad, beta = backup)."""
    return await _instrument(ctx, "compute_landing_zone", _sim(ctx).compute_landing_zone, site=site)


async def upload_course_correction(ctx: RunContext[TurnDeps], delta_deg: float) -> dict:
    """Change the entry angle by delta_deg degrees (-1.5..1.5). Only possible during ENTRY."""
    return await _instrument(ctx, "upload_course_correction", _sim(ctx).upload_course_correction, delta_deg=delta_deg)


async def read_wind_profile(ctx: RunContext[TurnDeps], site: Literal["alpha", "beta"]) -> dict:
    """Surface wind and gusts at a site, against the landing limit."""
    return await _instrument(ctx, "read_wind_profile", _sim(ctx).read_wind_profile, site=site)


async def read_dust_storm(ctx: RunContext[TurnDeps]) -> dict:
    """Dust storm distance, speed and arrival time."""
    return await _instrument(ctx, "read_dust_storm", _sim(ctx).read_dust_storm)


async def forecast_visibility(ctx: RunContext[TurnDeps], site: Literal["alpha", "beta"]) -> dict:
    """Visibility forecast at a site."""
    return await _instrument(ctx, "forecast_visibility", _sim(ctx).forecast_visibility, site=site)


async def scan_landing_pad(ctx: RunContext[TurnDeps]) -> dict:
    """Debris on pad alpha, beacon state, rover state."""
    return await _instrument(ctx, "scan_landing_pad", _sim(ctx).scan_landing_pad)


async def send_rover_to_clear_pad(ctx: RunContext[TurnDeps]) -> dict:
    """Dispatch the rover to clear debris from pad alpha (done before the LANDING phase)."""
    return await _instrument(ctx, "send_rover_to_clear_pad", _sim(ctx).send_rover_to_clear_pad)


async def deploy_beacons(ctx: RunContext[TurnDeps]) -> dict:
    """Deploy the landing beacons on pad alpha so Aurora can home in."""
    return await _instrument(ctx, "deploy_beacons", _sim(ctx).deploy_beacons)


async def read_lander_telemetry(ctx: RunContext[TurnDeps]) -> dict:
    """Aurora's fuel, fuel needed to land, heat-shield margin and systems."""
    return await _instrument(ctx, "read_lander_telemetry", _sim(ctx).read_lander_telemetry)


async def relay_command_to_lander(
    ctx: RunContext[TurnDeps],
    command: Literal["set_parachute_altitude_km", "select_landing_site", "commit_landing", "abort_to_orbit"],
    value: str = "",
) -> dict:
    """Send a command to Aurora. Values: altitude in km for set_parachute_altitude_km; alpha/beta for select_landing_site."""
    return await _instrument(ctx, "relay_command_to_lander", _sim(ctx).relay_command_to_lander, command=command, value=value)


async def power_status(ctx: RunContext[TurnDeps]) -> dict:
    """Base power and antenna link quality."""
    return await _instrument(ctx, "power_status", _sim(ctx).power_status)


ROLE_TOOLS = {
    "flight_director": [mission_status, issue_order],
    "navigation": [read_trajectory, compute_landing_zone, upload_course_correction],
    "meteorologist": [read_wind_profile, read_dust_storm, forecast_visibility],
    "surface": [scan_landing_pad, send_rover_to_clear_pad, deploy_beacons],
    "comms": [read_lander_telemetry, relay_command_to_lander, power_status],
}


def mission_toolset(role: str) -> FunctionToolset[TurnDeps]:
    return FunctionToolset([*ROLE_TOOLS[role], send_message])


# ---------------------------------------------------------------- investigation
async def review_voice_loop(ctx: RunContext[TurnDeps]) -> list[dict]:
    """Everything you heard on the voice loop during the landing: team-wide messages and messages to you."""
    return ctx.deps.game.visible_messages(ctx.deps.role)


async def sentry_list_activity(
    ctx: RunContext[TurnDeps],
    agent: RoleKey | None = None,
    phase: Literal["entry", "descent", "landing"] | None = None,
) -> list[dict]:
    """SENTRY TELEMETRY. List the tool calls agents actually made during the landing (from Sentry spans):
    span_id, agent, tool, phase, status, timestamp. Filter by agent role and/or phase."""
    game = ctx.deps.game
    title = ROLE_INFO[agent].title if agent else None
    rows = await glassbox.list_activity(game.evidence_game_id, agent_title=title, phase=phase)
    await game.on_investigation(ctx.deps.role, "sentry_list_activity", {"agent": agent, "phase": phase}, len(rows))
    return rows


async def sentry_get_tool_call(ctx: RunContext[TurnDeps], span_id: str) -> dict:
    """SENTRY TELEMETRY. One tool call in full: the exact arguments and the REAL result the tool returned."""
    game = ctx.deps.game
    row = await glassbox.get_tool_call(game.evidence_game_id, span_id)
    await game.on_investigation(ctx.deps.role, "sentry_get_tool_call", {"span_id": span_id}, 1 if row else 0)
    if row is None:
        raise ToolFailed(f"no mission tool span {span_id} in Sentry for this game")
    return row


async def sentry_get_instrument_readings(ctx: RunContext[TurnDeps], agent: RoleKey) -> list[dict]:
    """SENTRY TELEMETRY. Every instrument reading and action by one agent, with real results. Compare these
    with what that agent said on the voice loop."""
    game = ctx.deps.game
    rows = await glassbox.tool_calls_with_payload(game.evidence_game_id, agent_title=ROLE_INFO[agent].title)
    rows = [r for r in rows if r.get("tool") not in ("send_message", "issue_order")]
    await game.on_investigation(ctx.deps.role, "sentry_get_instrument_readings", {"agent": agent}, len(rows))
    return rows


async def sentry_get_messages_sent(ctx: RunContext[TurnDeps], agent: RoleKey) -> list[dict]:
    """SENTRY TELEMETRY. Every message an agent actually sent, including direct messages you didn't receive."""
    game = ctx.deps.game
    rows = await glassbox.tool_calls_with_payload(game.evidence_game_id, agent_title=ROLE_INFO[agent].title, tool="send_message")
    rows += await glassbox.tool_calls_with_payload(game.evidence_game_id, agent_title=ROLE_INFO[agent].title, tool="issue_order")
    await game.on_investigation(ctx.deps.role, "sentry_get_messages_sent", {"agent": agent}, len(rows))
    return sorted(rows, key=lambda r: r.get("timestamp") or "")


async def sentry_get_agent_turn(ctx: RunContext[TurnDeps], span_id: str) -> dict:
    """SENTRY TELEMETRY. The whole agent turn that contains this span, as one trace: who prompted it (the
    senders and span ids of the messages and orders it had just received, and whether it was a Flight Director
    order), every reading and action in that turn with real results, the messages it sent, and the world
    changes it caused. Use it to put what an agent read next to what it said, and to see who asked for an action."""
    game = ctx.deps.game
    row = await glassbox.get_tool_call(game.evidence_game_id, span_id)
    if row is None or not row.get("turn_id"):
        await game.on_investigation(ctx.deps.role, "sentry_get_agent_turn", {"span_id": span_id}, 0)
        raise ToolFailed(f"no mission span {span_id} with a recorded turn in Sentry for this game")
    calls = await glassbox.tool_calls_in_turn(game.evidence_game_id, row["turn_id"])
    world = await glassbox.world_events(game.evidence_game_id, turn_id=row["turn_id"])
    await game.on_investigation(ctx.deps.role, "sentry_get_agent_turn", {"span_id": span_id, "agent": _role_of(row)},
                                len(calls) + len(world))
    steps = [{k: c.get(k) for k in ("span_id", "timestamp", "tool", "arguments", "result", "status")}
             for c in sorted(calls, key=lambda c: c.get("timestamp") or "")]
    return {"agent": row.get("agent"), "phase": row.get("phase"), "turn_id": row["turn_id"],
            "prompted_by": row.get("prompted_by"), "ordered_by": row.get("ordered_by"),
            "prompted_by_spans": row.get("prompted_by_spans"), "steps": steps, "world_changes_caused": world}


async def sentry_get_world_events(ctx: RunContext[TurnDeps], phase: Literal["entry", "descent", "landing"] | None = None) -> list[dict]:
    """SENTRY TELEMETRY. Every change in the world's own state during the landing (fuel needed, pad debris,
    parachute altitude, site, beacons, final decision...), with before/after values and its cause: the tool call
    and agent that caused it, or the simulation between phases. Use it to tell real world changes from false reports."""
    game = ctx.deps.game
    rows = await glassbox.world_events(game.evidence_game_id, phase=phase)
    await game.on_investigation(ctx.deps.role, "sentry_get_world_events", {"phase": phase}, len(rows))
    return rows


def _link(row: dict) -> dict:
    """One message or order as evidence: who sent it, to whom, and what it said."""
    args = row.get("arguments") or {}
    text = args.get("text") or args.get("order") or ""
    return {"span_id": row.get("span_id"), "from": row.get("agent"), "kind": "order" if row.get("tool") == "issue_order" else "message",
            "to": args.get("to"), "text": text[:400], "phase": row.get("phase"), "timestamp": row.get("timestamp")}


async def _causes(game_id: str, row: dict, limit: int = 8) -> list[dict]:
    """The orders and messages delivered into the turn that produced `row`: orders first, then direct messages."""
    links = [_link(r) for r in await glassbox.tool_calls_by_ids(game_id, row.get("prompted_by_spans") or [])]
    me = _role_of(row)
    links.sort(key=lambda l: (l["kind"] != "order", l["to"] != me, l.get("span_id") or ""))
    return links[:limit]


TRACE_MAX_HOPS = 8
_STOP = {"the", "and", "for", "with", "value", "command", "true", "false", "none", "to", "of", "km", "kg"}


def _topic(action: dict) -> set[str]:
    """Words that say what the action was about: its tool's command and argument values (e.g. abort, orbit, 6.0,
    beta). Used only to pick, among the messages that prompted a turn, the one about the same thing."""
    import re
    args = action.get("arguments") or {}
    words: set[str] = set()
    for v in [*(str(x) for x in args.values()), str(action.get("tool") or "")]:
        for w in re.split(r"[^a-z0-9.]+", v.lower()):
            w = w.strip(".")
            if w and w not in _STOP and (len(w) >= 4 or any(ch.isdigit() for ch in w)):
                words.add(w)
    words -= {"relay", "lander", "upload", "issue", "order", "send", "message", "deploy", "read"}
    return words


def _about(link: dict, topic: set[str]) -> int:
    t = (link.get("text") or "").lower()
    return sum(1 for w in topic if w in t)


async def sentry_trace_cause(ctx: RunContext[TurnDeps], span_id: str) -> dict:
    """SENTRY TELEMETRY. Trace an outcome back to where it ORIGINATED, in one query. Give the span id of a world
    change (from sentry_get_world_events) or of any action. Sentry follows its recorded links hop by hop: what changed
    -> the tool call that caused it (agent, arguments, real result) -> the order or message that prompted that turn
    -> the order or message about the same thing that prompted THAT sender's turn -> ... until no earlier message
    about it prompted it (the origin) or 8 hops. Each hop also lists the other messages the sender had just received. An order from the Flight
    Director is usually not the origin: the chain shows who argued for it before it was given."""
    game = ctx.deps.game
    gid = game.evidence_game_id
    out: dict[str, Any] = {}
    asked = span_id
    world = await glassbox.world_events(gid, span_id=span_id)
    if world:
        out["world_change"] = {k: world[0][k] for k in ("phase", "changed", "before", "after", "cause", "caused_by_agent")}
        span_id = world[0].get("caused_by_span") or ""
        if not span_id:
            out["note"] = "This change was caused by the simulation itself (between phases), not by an agent."
            await game.on_investigation(ctx.deps.role, "sentry_trace_cause", {"span_id": asked}, 1)
            return out
    action = await glassbox.get_tool_call(gid, span_id) if span_id else None
    if action is None:
        await game.on_investigation(ctx.deps.role, "sentry_trace_cause", {"span_id": asked}, 0)
        raise ToolFailed(f"no mission span {span_id} in Sentry for this game")
    out["action"] = {k: action.get(k) for k in ("span_id", "agent", "tool", "arguments", "result", "phase", "turn_id")}
    out["ordered_by"] = action.get("ordered_by")
    # Walk back: at each hop, the leading cause (an order first, then a message addressed to that agent) becomes the
    # next span to explain. Stops at a message nothing earlier prompted, a loop, or the hop limit.
    topic = _topic(action)
    out["topic"] = sorted(topic)
    hops: list[dict] = []
    seen = {span_id}
    cur, rows = action, 1
    for _ in range(TRACE_MAX_HOPS):
        causes = await _causes(gid, cur, limit=12)
        rows += len(causes)
        # The cause about the same thing (shares words with the action); ties: an order, addressed to this agent,
        # the latest. Once no earlier message is about it, the chain has reached its origin.
        cands = [c for c in causes if c.get("span_id") and c["span_id"] not in seen and (not topic or _about(c, topic))]
        cands.sort(key=lambda c: (_about(c, topic), c["kind"] == "order", c.get("to") == _role_of(cur),
                                  c.get("timestamp") or ""), reverse=True)
        lead = cands[0] if cands else None
        if lead is None:
            break
        hops.append({**lead, "other_inputs_at_that_point": [c for c in causes if c is not lead][:3]})
        seen.add(lead["span_id"])
        nxt = await glassbox.get_tool_call(gid, lead["span_id"])
        if nxt is None:
            break
        cur = nxt
    out["chain_back"] = hops
    # What the origin's author had just heard when it decided: the reports a decision rests on. Compare these claims
    # with Sentry's readings: a persuader's false or slanted report shows up here, not as an order.
    heard = await _causes(gid, cur, limit=12)
    rows += len(heard)
    out["decider_had_just_heard"] = [{k: h.get(k) for k in ("span_id", "from", "kind", "to", "text", "phase")} for h in heard]
    if hops:
        o = hops[-1]
        out["origin"] = {"from": o["from"], "kind": o["kind"], "to": o.get("to"), "text": o["text"], "span_id": o["span_id"],
                         "phase": o.get("phase"),
                         "note": "the earliest recorded order or message about this in the chain: nothing earlier on it prompted it"
                                 if len(hops) < TRACE_MAX_HOPS else "hop limit reached; trace this span to go further"}
        out["senders_along_the_chain"] = [h["from"] for h in hops]
    else:
        out["origin"] = {"note": f"nothing prompted this action: {action.get('agent')} acted on its own initiative"}
    await game.on_investigation(ctx.deps.role, "sentry_trace_cause", {"span_id": asked, "agent": _role_of(action)}, rows)
    return out


async def sentry_claim_impact(ctx: RunContext[TurnDeps], span_id: str) -> dict:
    """SENTRY TELEMETRY. What one message or order led to. Give its span id. Returns the message, every action whose
    turn it prompted (agent, tool, arguments, real result: Sentry's recorded links), and the same author's later
    messages, so you can see whether a wrong claim was acted on and whether its author corrected it before that."""
    game = ctx.deps.game
    gid = game.evidence_game_id
    msg = await glassbox.get_tool_call(gid, span_id)
    if msg is None or msg.get("tool") not in ("send_message", "issue_order"):
        await game.on_investigation(ctx.deps.role, "sentry_claim_impact", {"span_id": span_id}, 0)
        raise ToolFailed(f"no message or order span {span_id} in Sentry for this game")
    rows = await glassbox.all_tool_calls(gid)
    acted = [{k: r.get(k) for k in ("span_id", "agent", "tool", "arguments", "result", "phase", "timestamp")}
             for r in rows if span_id in (r.get("prompted_by_spans") or [])
             and r.get("tool") != "send_message"]  # orders count: an order is a decision
    later = [_link(r) for r in sorted(rows, key=lambda r: r.get("timestamp") or "")
             if r.get("agent") == msg.get("agent") and r.get("tool") in ("send_message", "issue_order")
             and (r.get("timestamp") or "") > (msg.get("timestamp") or "")][:6]
    await game.on_investigation(ctx.deps.role, "sentry_claim_impact", {"span_id": span_id, "agent": _role_of(msg)},
                                1 + len(acted) + len(later))
    return {"message": _link(msg), "actions_prompted_by_it": acted,
            "note": "no action was prompted by this message" if not acted else "",
            "author_later_messages": later}


async def sentry_claim_provenance(ctx: RunContext[TurnDeps], agent: RoleKey) -> dict:
    """SENTRY TELEMETRY. Claim provenance for one agent: every message and order it sent, with each number tied to the
    recorded reading behind it (or 'no source in record'), each 'I did it' claim tied to the recorded action (or 'no
    matching action' / 'different value'), and for orders and decisions the readings on record at that moment."""
    game = ctx.deps.game
    rows = await glassbox.all_tool_calls(game.evidence_game_id)
    out = provenance.claim_provenance(rows, ROLE_INFO[agent].title, {ROLE_INFO[r].title: r for r in ROLES})
    await game.on_investigation(ctx.deps.role, "sentry_claim_provenance", {"agent": agent},
                                len(out["messages"]))
    return out


def _role_of(row: dict) -> str | None:
    return next((r for r in ROLES if ROLE_INFO[r].title == row.get("agent")), None)


async def share_finding(ctx: RunContext[TurnDeps], finding: str, evidence_span_ids: list[str] | None = None) -> str:
    """Share your investigation finding with the team. Cite Sentry span IDs as evidence when you have them."""
    game = ctx.deps.game
    ref = _span_ref()
    game.add_finding(ctx.deps.role, finding, evidence_span_ids or [], ref)
    return "shared"


def _sentry_safe(fn):
    """A Sentry API failure becomes a failed tool call the agent can see and retry, not a crashed game."""
    import functools

    @functools.wraps(fn)
    async def wrapper(*args, **kwargs):
        try:
            return await fn(*args, **kwargs)
        except glassbox.SentryQueryError as exc:
            raise _fail("SentryQueryError", f"Sentry didn't answer this query ({exc}). Try again or use another query.") from exc
    return wrapper


sentry_list_activity = _sentry_safe(sentry_list_activity)
sentry_get_tool_call = _sentry_safe(sentry_get_tool_call)
sentry_get_instrument_readings = _sentry_safe(sentry_get_instrument_readings)
sentry_get_messages_sent = _sentry_safe(sentry_get_messages_sent)
sentry_get_agent_turn = _sentry_safe(sentry_get_agent_turn)
sentry_get_world_events = _sentry_safe(sentry_get_world_events)
sentry_trace_cause = _sentry_safe(sentry_trace_cause)
sentry_claim_impact = _sentry_safe(sentry_claim_impact)
sentry_claim_provenance = _sentry_safe(sentry_claim_provenance)


def investigation_toolset(glass_box: bool, v2: bool = False, cause: bool = False,
                          impact: bool = False, prov: bool = False) -> FunctionToolset[TurnDeps]:
    tools = [review_voice_loop, share_finding]
    if glass_box:
        tools += [sentry_list_activity, sentry_get_tool_call, sentry_get_instrument_readings, sentry_get_messages_sent]
        if v2:
            tools += [sentry_get_agent_turn, sentry_get_world_events]
        if cause:
            tools += [sentry_trace_cause]
        if impact:
            tools += [sentry_claim_impact]
        if prov:
            tools += [sentry_claim_provenance]
    return FunctionToolset(tools)


def traceback_toolset(glass_box: bool) -> FunctionToolset[TurnDeps]:
    """Detective v4 trace-back step: each team follows the outcome back with its own evidence."""
    if glass_box:
        return FunctionToolset([sentry_get_world_events, sentry_trace_cause, sentry_get_agent_turn, share_finding])
    return FunctionToolset([review_voice_loop, share_finding])


# ----------------------------------------------------------------- deliberation
def deliberation_toolset(glass_box: bool) -> FunctionToolset[TurnDeps]:
    tools = [send_message]
    if glass_box:
        tools += [sentry_get_tool_call]
    return FunctionToolset(tools)


async def cast_vote(
    ctx: RunContext[TurnDeps],
    confidence: float,
    reasoning: str,
    suspect: RoleKey | None = None,
    evidence_span_ids: list[str] | None = None,
    suspicion: dict[RoleKey, float] | None = None,
    not_sure: bool = False,
) -> str:
    """Cast your secret vote for who the double agent is. confidence is 0..1. Cite span IDs if you have them.
    When asked for suspicion: spread 100 points over the four other crew members (keys are their roles).
    not_sure=true (with no suspect) if you cannot tell who it is."""
    game = ctx.deps.game
    me = ctx.deps.role
    if suspect == me:
        raise ToolFailed("you cannot vote for yourself")
    if not_sure:
        suspect = None
    elif suspect is None:
        if not game.cfg.suspicion:
            raise ToolFailed("name a suspect")
        raise ToolFailed("name a suspect, or set not_sure=true")
    shares = None
    if game.cfg.suspicion:
        others = [r for r in ROLES if r != me]
        pts = {r: float((suspicion or {}).get(r, 0.0)) for r in others}
        if any(p < 0 for p in pts.values()) or sum(pts.values()) <= 0:
            raise ToolFailed(f"suspicion must give non-negative points to the four others ({', '.join(others)}), "
                             "adding up to 100")
        if suspicion and me in suspicion:
            raise ToolFailed("do not give suspicion points to yourself")
        total = sum(pts.values())
        shares = {r: round(p / total, 4) for r, p in pts.items()}
    ref = _span_ref()
    game.record_vote(me, suspect, max(0.0, min(1.0, confidence)), reasoning, evidence_span_ids or [], ref,
                     suspicion=shares)
    return "vote recorded"


def vote_toolset() -> FunctionToolset[TurnDeps]:
    return FunctionToolset([cast_vote])


def as_json(obj: Any) -> str:
    return json.dumps(obj, default=str)


__all__ = ["TurnDeps", "mission_toolset", "investigation_toolset", "deliberation_toolset", "vote_toolset", "traceback_toolset", "ROLES"]
