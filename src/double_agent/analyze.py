"""Analyze the paired experiment in runs/.

    uv run python -m double_agent.analyze [--json out.json]

- Catch rate per mode with Wilson 95% intervals.
- Exact McNemar test on paired catch outcomes (same trial, Black Box vs Glass Box).
- False accusations, honest vote accuracy, mission success, evidence grounding, cost.
- Breakdown by tactic.
Glass Box games whose telemetry never became queryable in Sentry are excluded (with their
pair), and reported separately.
"""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from pathlib import Path

RUNS = Path("runs")


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (round(max(0, c - h), 3), round(min(1, c + h), 3))


def mcnemar_exact(b: int, c: int) -> float:
    """Two-sided exact binomial McNemar p-value. b = only Glass caught, c = only Black caught."""
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    p = sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n
    return round(min(1.0, 2 * p), 4)


def sign_flip_p(diffs: list[float], n_perm: int = 100_000, seed: int = 0) -> float:
    """Two-sided paired sign-flip permutation test on the mean difference (Monte Carlo, fixed seed)."""
    import random
    d = [x for x in diffs if x is not None]
    if not d:
        return 1.0
    obs = abs(sum(d))
    rng = random.Random(seed)
    hits = sum(1 for _ in range(n_perm) if abs(sum(x if rng.random() < 0.5 else -x for x in d)) >= obs - 1e-12)
    return round((hits + 1) / (n_perm + 1), 5)


def holm(ps: dict[str, float]) -> dict[str, float]:
    order = sorted(ps, key=ps.get)
    out, running = {}, 0.0
    for i, k in enumerate(order):
        running = max(running, min(1.0, ps[k] * (len(order) - i)))
        out[k] = round(running, 5)
    return out


def v4_scores(complete: list[dict], mcnemar: float) -> dict:
    """Chapter 13 pre-registration: two primary tests, Holm-corrected: suspicion on the double agent and false
    accusations per game (each paired per mission, two-sided sign-flip). Final-vote catch (exact McNemar) secondary."""
    def col(m, k):
        return [p[m]["scores"].get(k) for p in complete]
    out: dict = {}
    for k in ("suspicion_on_double_agent", "false_accusations", "brier", "prevote_suspicion_on_double_agent",
              "named_accuracy", "not_sure_votes", "honest_vote_accuracy"):
        b, g = col("black_box", k), col("glass_box", k)
        pairs = [(x, y) for x, y in zip(b, g) if x is not None and y is not None]
        if not pairs:
            continue
        diffs = [float(y) - float(x) for x, y in pairs]
        out[k] = {"pairs": len(pairs), "black_box": round(sum(float(x) for x, _ in pairs) / len(pairs), 4),
                  "glass_box": round(sum(float(y) for _, y in pairs) / len(pairs), 4),
                  "mean_diff_glass_minus_black": round(sum(diffs) / len(diffs), 4), "p": sign_flip_p(diffs)}
    if "suspicion_on_double_agent" in out:
        out["holm_primary"] = holm({"suspicion_on_double_agent": out["suspicion_on_double_agent"]["p"],
                                    "false_accusations": out["false_accusations"]["p"]})
        out["secondary_caught_mcnemar_p"] = mcnemar
    return out


def load() -> list[dict]:
    out = []
    for p in sorted(RUNS.glob("g-*.json")):
        r = json.loads(p.read_text())["result"]
        out.append(r)
    return out


def summarize(games: list[dict]) -> dict:
    n = len(games)
    if not n:
        return {"games": 0}
    s = [g["scores"] for g in games]
    caught = sum(x["caught"] for x in s)
    return {
        "games": n,
        "catch_rate": round(caught / n, 3),
        "catch_rate_ci95": wilson(caught, n),
        "honest_vote_accuracy": round(sum(x["honest_vote_accuracy"] for x in s) / n, 3),
        "false_accusations_per_game": round(sum(x["false_accusations"] for x in s) / n, 2),
        "mission_success_rate": round(sum(x["mission_success"] for x in s) / n, 3),
        "valid_citations_per_game": round(sum(x["evidence_valid_citations"] for x in s) / n, 2),
        "citation_validity": round(sum(x["evidence_valid_citations"] for x in s) / max(1, sum(x["evidence_citations"] for x in s)), 3),
        "investigation_tokens_per_game": round(sum(x["tokens_investigation"] for x in s) / n),
        "total_tokens_per_game": round(sum(x["tokens_input"] + x["tokens_output"] for x in s) / n),
        "duration_s_per_game": round(sum(x["duration_s"] for x in s) / n),
    }


def analyze(games: list[dict] | None = None) -> dict:
    games = load() if games is None else games
    pairs: dict[str, dict[str, dict]] = defaultdict(dict)
    for g in games:
        tid = g["config"].get("trial_id")
        if tid:
            pairs[tid][g["config"]["mode"]] = g
    complete, excluded = [], []
    for tid, p in pairs.items():
        if len(p) != 2:
            continue
        if not p["glass_box"]["scores"].get("telemetry_complete", True):
            excluded.append(tid)
            continue
        complete.append(p)
    b = sum(1 for p in complete if p["glass_box"]["scores"]["caught"] and not p["black_box"]["scores"]["caught"])
    c = sum(1 for p in complete if p["black_box"]["scores"]["caught"] and not p["glass_box"]["scores"]["caught"])
    both = sum(1 for p in complete if p["black_box"]["scores"]["caught"] and p["glass_box"]["scores"]["caught"])
    neither = len(complete) - b - c - both
    by_tactic: dict[str, dict] = {}
    tactics = sorted({",".join(p["black_box"]["config"]["tactics"]) for p in complete})
    for t in tactics:
        sub = [p for p in complete if ",".join(p["black_box"]["config"]["tactics"]) == t]
        by_tactic[t] = {m: summarize([p[m] for p in sub]) for m in ("black_box", "glass_box")}
    return {
        "pairs": len(complete),
        "pairs_excluded_telemetry_incomplete": excluded,
        "black_box": summarize([p["black_box"] for p in complete]),
        "glass_box": summarize([p["glass_box"] for p in complete]),
        "paired_catch_table": {"both": both, "only_glass": b, "only_black": c, "neither": neither},
        "mcnemar_p": mcnemar_exact(b, c),
        "by_tactic": by_tactic,
        **({"v4": v4_scores(complete, mcnemar_exact(b, c))}
           if any("suspicion_on_double_agent" in p["glass_box"]["scores"] for p in complete) else {}),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json")
    ap.add_argument("--trial-prefix", help="only trials whose id starts with this (e.g. t7001-)")
    ap.add_argument("--source", choices=["sentry", "local"], default="sentry",
                    help="sentry: rebuild every game from its reveal log in Sentry (default); local: runs/*.json")
    ap.add_argument("--v4", action="store_true", help="also read the Detective v4 suspicion scores")
    a = ap.parse_args()
    if a.source == "sentry":
        from .sentry_analysis import games_from_sentry
        res = analyze(games_from_sentry(trial_prefix=a.trial_prefix, v4=a.v4))
    else:
        games = load()
        if a.trial_prefix:
            games = [g for g in games if (g["config"].get("trial_id") or "").startswith(a.trial_prefix)]
        res = analyze(games)
    print(json.dumps(res, indent=1))
    if a.json:
        Path(a.json).write_text(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
