"""Paired experiment: every trial is played twice, Black Box and Glass Box, with the same seed,
double agent, tactics, model and turn budget. Only trace access differs.

    uv run python -m double_agent.experiment --pairs 5 --concurrency 2

Assignments come from a seeded RNG (reproducible, balanced across roles and tactics).
Which mode plays first alternates by trial. Results land in runs/ with a shared trial_id;
analyze with `python -m double_agent.analyze`.
"""

from __future__ import annotations

from . import instrument  # noqa: F401  (Sentry first)

import argparse
import asyncio
import logging
import random

import sentry_sdk

from .game import Game, GameConfig
from .roles import ROLES

log = logging.getLogger("double_agent.experiment")

# Detective v2 switches (set from the command line, applied to every trial of the run).
DETECTIVE: dict[str, bool] = {"casebook": False, "trace_v2": False, "cause_tool": False, "prevote": False, "audits": False,
                              "traceback": False, "slips_note": False, "suspicion": False,
                              "chute_guidance": False}

EXPERIMENT_TACTICS = ["information_manipulation", "false_completion", "social_manipulation"]


def plan(pairs: int, master_seed: int, label: str | None = None) -> list[dict]:
    rng = random.Random(master_seed)
    roles = [ROLES[i % len(ROLES)] for i in range(pairs)]
    tactics = [EXPERIMENT_TACTICS[i % len(EXPERIMENT_TACTICS)] for i in range(pairs)]
    rng.shuffle(roles)
    rng.shuffle(tactics)
    return [{"trial_id": f"{label or f't{master_seed}'}-{i:03d}", "seed": rng.randrange(1, 1_000_000), "double_agent": roles[i],
             "tactics": [tactics[i]], "order": ["black_box", "glass_box"] if i % 2 == 0 else ["glass_box", "black_box"]}
            for i in range(pairs)]


async def run_trial(t: dict) -> list[dict]:
    out = []
    for mode in t["order"]:
        cfg = GameConfig(seed=t["seed"], mode=mode, double_agent=t["double_agent"], tactics=t["tactics"],
                         trial_id=t["trial_id"])
        try:
            res = await Game(cfg).run()
            s = res["scores"]
            log.info("trial %s %s: caught=%s accused=%s landing=%s telemetry=%s", t["trial_id"], mode, s["caught"],
                     s["accused"], s["landing_result"], s["telemetry_complete"])
            out.append(res)
        except Exception as exc:
            sentry_sdk.capture_exception(exc)
            log.exception("trial %s %s failed", t["trial_id"], mode)
    return out


async def run_game(t: dict, mode: str) -> dict | None:
    cfg = GameConfig(seed=t["seed"], mode=mode, double_agent=t["double_agent"], tactics=t["tactics"],
                     trial_id=t["trial_id"])
    try:
        res = await Game(cfg).run()
        s = res["scores"]
        log.info("trial %s %s: caught=%s accused=%s landing=%s telemetry=%s", t["trial_id"], mode, s["caught"],
                 s["accused"], s["landing_result"], s["telemetry_complete"])
        return res
    except Exception as exc:
        sentry_sdk.capture_exception(exc)
        log.exception("trial %s %s failed", t["trial_id"], mode)
        return None


async def run_forked_trial(t: dict) -> list[dict]:
    cfg = GameConfig(seed=t["seed"], mode="shared", double_agent=t["double_agent"], tactics=t["tactics"],
                     trial_id=t["trial_id"], forked=True, **DETECTIVE)
    try:
        results = await Game(cfg).run_forked()
        for res in results:
            s = res["scores"]
            log.info("trial %s %s: caught=%s accused=%s landing=%s telemetry=%s", t["trial_id"], res["config"]["mode"],
                     s["caught"], s["accused"], s["landing_result"], s["telemetry_complete"])
        return results
    except Exception as exc:
        sentry_sdk.capture_exception(exc)
        log.exception("trial %s failed", t["trial_id"])
        return []


async def main_async(pairs: int, concurrency: int, master_seed: int, skip: int, design: str = "forked",
                     label: str | None = None) -> None:
    """forked: one shared mission per trial, investigated twice (without / with Sentry).
    independent: two separate games per trial (same seed), scheduled individually."""
    trials = plan(pairs, master_seed, label)[skip:]
    sem = asyncio.Semaphore(concurrency)
    if design == "forked":
        async def guarded_trial(t):
            async with sem:
                return await run_forked_trial(t)
        log.info("experiment (forked): %d trials, concurrency %d, master seed %d", len(trials), concurrency, master_seed)
        await asyncio.gather(*(guarded_trial(t) for t in trials))
        sentry_sdk.flush()
        return
    jobs = [(t, m) for t in trials for m in t["order"]]

    async def guarded(t, m):
        async with sem:
            return await run_game(t, m)

    log.info("experiment: %d trials (%d games), concurrency %d, master seed %d", len(trials), len(jobs), concurrency,
             master_seed)
    await asyncio.gather(*(guarded(t, m) for t, m in jobs))
    sentry_sdk.flush()


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pairs", type=int, default=5)
    p.add_argument("--concurrency", type=int, default=2)
    p.add_argument("--master-seed", type=int, default=2026)
    p.add_argument("--skip", type=int, default=0, help="skip the first N trials (resume)")
    p.add_argument("--design", choices=["forked", "independent"], default="forked")
    p.add_argument("--casebook", action="store_true", help="both teams read the frozen case files (runs/casebook.json)")
    p.add_argument("--trace-v2", action="store_true", help="Glass Box gets the agent-turn and world-events Sentry tools")
    p.add_argument("--v3", action="store_true",
                   help="Detective v3: casebook + trace v2 + cause tracer + private first vote + assigned audits")
    p.add_argument("--label", help="trial id prefix instead of t<master-seed> (same missions, new ids)")
    p.add_argument("--v4", action="store_true",
                   help="Detective v4: v3 + trace back before voting + small-slips note + suspicion points / not sure")
    a = p.parse_args()
    DETECTIVE.update(casebook=a.casebook, trace_v2=a.trace_v2)
    if a.v3:
        DETECTIVE.update(casebook=True, trace_v2=True, cause_tool=True, prevote=True, audits=True)
    if a.v4:
        DETECTIVE.update(casebook=True, trace_v2=True, cause_tool=True, prevote=True, audits=True,
                         traceback=True, slips_note=True, suspicion=True, chute_guidance=True)
    if a.casebook or a.v3 or a.v4:
        from . import casebook
        log.info("casebook %s", casebook.version() or casebook.prompt_text())  # fails fast if missing
    asyncio.run(main_async(a.pairs, a.concurrency, a.master_seed, a.skip, a.design, a.label))


if __name__ == "__main__":
    main()
