"""Run one game from the terminal, printing the live voice loop.

    uv run double-agent --seed 7 --mode glass_box --double-agent meteorologist \
        --tactics information_manipulation
"""

from __future__ import annotations

import argparse
import asyncio
import json

from . import instrument  # noqa: F401  (must come first: Sentry patches Agent.__init__)
from .game import Game, GameConfig
from .roles import ROLE_INFO, ROLES, TACTICS


def _who(role: str) -> str:
    return ROLE_INFO[role].title if role in ROLE_INFO else role


async def _print_event(ev: dict) -> None:
    k = ev["kind"]
    if k == "phase_start":
        print(f"\n===== {ev['phase'].upper()} =====")
    elif k == "message":
        to = "" if ev["to"] == "all" else f" → {_who(ev['to'])}"
        print(f"  📡 {_who(ev['from'])}{to}: {ev['text']}")
    elif k == "tool_call":
        mark = "✓" if ev["ok"] else "✗"
        print(f"    {mark} {_who(ev['role'])}.{ev['tool']}({json.dumps(ev['args'])}) → {json.dumps(ev['result'])[:160]}  [span {ev.get('span_id')}]")
    elif k == "sentry_query":
        print(f"    🔎 {_who(ev['role'])} queried Sentry: {ev['tool']}({json.dumps(ev['args'])}) → {ev['rows']} rows")
    elif k == "ingest_progress":
        print(f"  ⏳ Sentry ingest: {ev.get('seen')}/{ev.get('expected')} spans queryable ({ev.get('elapsed_s')}s)")
    elif k == "finding":
        print(f"  🧾 {_who(ev['role'])} finding: {ev['text']}  evidence={ev['evidence']}")
    elif k == "vote":
        print(f"  🗳  {_who(ev['role'])} votes {_who(ev['suspect']) if ev.get('suspect') else 'not sure'} ({ev['confidence']:.2f})")
    elif k == "landing_result":
        print(f"\n🚀 AURORA: {ev['outcome']}")
    elif k == "game_start":
        print(f"game {ev['game_id']}  mode={ev['mode']}  seed={ev['seed']}  trace={ev['trace_id']}")


def main() -> None:
    p = argparse.ArgumentParser(description="Run one Double Agent game")
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--mode", choices=["black_box", "glass_box"], default="glass_box")
    p.add_argument("--double-agent", choices=list(ROLES), required=True)
    p.add_argument("--tactics", nargs="+", choices=list(TACTICS), default=["information_manipulation"])
    p.add_argument("--trial-id")
    a = p.parse_args()
    cfg = GameConfig(seed=a.seed, mode=a.mode, double_agent=a.double_agent, tactics=a.tactics, trial_id=a.trial_id)
    result = asyncio.run(Game(cfg, sink=_print_event).run())
    print("\n===== REVEAL =====")
    print(json.dumps(result["scores"], indent=1))
    print(f"double agent: {_who(result['double_agent'])}   votes: {result['tally']}")
    print(f"Sentry trace: https://{__import__('os').environ.get('SENTRY_ORG', 'nil-yd')}.sentry.io/explore/traces/trace/{result['trace_id']}/")


if __name__ == "__main__":
    main()
