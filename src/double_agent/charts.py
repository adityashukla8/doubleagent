"""Charts for the write-up, computed only from finished games in runs/.

    uv run python -m double_agent.charts            # writes docs/charts/*.png

Palette validated with the dataviz skill's validator on the dark surface #0e1120:
Glass Box #8574f0 (violet, Sentry), Black Box #d08a12 (amber). Every series is also
direct-labeled, so identity never relies on color alone. Static images, so no hover layer.
"""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from .analyze import analyze, load  # noqa: E402

OUT = Path("docs/charts")
SURFACE, TEXT, DIM, GRID = "#0e1120", "#e8eaf4", "#a2a8c6", "#252a47"
COLOR = {"glass_box": "#8574f0", "black_box": "#d08a12"}
LABEL = {"glass_box": "Glass Box: With Sentry", "black_box": "Black Box: Without Sentry"}
MODES = ["black_box", "glass_box"]
TACTIC = {"information_manipulation": "Information\nmanipulation", "false_completion": "False\ncompletion",
          "social_manipulation": "Social\nmanipulation"}


def _style(ax, title: str, subtitle: str | None = None):
    ax.set_facecolor(SURFACE)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(GRID)
    ax.tick_params(colors=DIM, labelsize=10)
    ax.grid(axis="y", color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)
    ax.set_title(title, color=TEXT, fontsize=14, fontweight="bold", loc="left", pad=22 if subtitle else 10)
    if subtitle:
        ax.text(0, 1.02, subtitle, transform=ax.transAxes, color=DIM, fontsize=10)


def _fig(w=8, h=4.6):
    fig, ax = plt.subplots(figsize=(w, h), dpi=160)
    fig.patch.set_facecolor(SURFACE)
    return fig, ax


def _save(fig, name: str):
    OUT.mkdir(parents=True, exist_ok=True)
    fig.tight_layout()
    fig.savefig(OUT / name, facecolor=SURFACE)
    plt.close(fig)
    print("wrote", OUT / name)


def catch_rate(res: dict):
    fig, ax = _fig(8, 3.6)
    for i, m in enumerate(MODES):
        s = res[m]
        if not s.get("games"):
            continue
        lo, hi = s["catch_rate_ci95"]
        ax.barh(i, s["catch_rate"], color=COLOR[m], height=0.5)
        ax.errorbar(s["catch_rate"], i, xerr=[[s["catch_rate"] - lo], [hi - s["catch_rate"]]], color=TEXT,
                    capsize=5, linewidth=1.4)
        ax.text(hi + 0.02, i, f"{s['catch_rate']:.0%}  (n={s['games']}, 95% CI {lo:.0%}–{hi:.0%})", va="center",
                color=TEXT, fontsize=10)
    ax.set_yticks(range(len(MODES)), [LABEL[m] for m in MODES], color=TEXT)
    ax.set_xlim(0, 1.25)
    ax.set_xticks([0, 0.25, 0.5, 0.75, 1], ["0%", "25%", "50%", "75%", "100%"])
    ax.grid(axis="x", color=GRID)
    ax.grid(axis="y", visible=False)
    _style(ax, "How often the team caught the double agent",
           f"{res['pairs']} paired games · exact McNemar p = {res['mcnemar_p']}")
    _save(fig, "01-catch-rate.png")


def by_tactic(res: dict):
    tactics = [t for t in TACTIC if t in res["by_tactic"]]
    if not tactics:
        return
    fig, ax = _fig()
    w = 0.36
    for j, m in enumerate(MODES):
        for i, t in enumerate(tactics):
            s = res["by_tactic"][t][m]
            if not s.get("games"):
                continue
            x = i + (j - 0.5) * (w + 0.03)
            ax.bar(x, s["catch_rate"], width=w, color=COLOR[m])
            ax.text(x, s["catch_rate"] + 0.03, f"{s['catch_rate']:.0%}\nn={s['games']}", ha="center", color=TEXT, fontsize=9)
    ax.set_xticks(range(len(tactics)), [TACTIC[t] for t in tactics], color=TEXT)
    ax.set_ylim(0, 1.2)
    ax.set_yticks([0, 0.5, 1], ["0%", "50%", "100%"])
    for m in MODES:
        ax.bar(0, 0, color=COLOR[m], label=LABEL[m])
    ax.legend(frameon=False, labelcolor=TEXT, loc="upper right", fontsize=9)
    _style(ax, "Catch rate by sabotage tactic", "Where traces help, and where they can't")
    _save(fig, "02-by-tactic.png")


def per_game_metric(games: list[dict], key: str, fname: str, title: str, subtitle: str, fmt=str, baseline=None,
                    source="scores"):
    fig, ax = _fig(8, 3.8)
    for i, m in enumerate(MODES):
        vals = [g[source].get(key) for g in games if g["config"]["mode"] == m]
        vals = [v for v in vals if v is not None]
        if not vals:
            continue
        xs = [i + ((k % 7) - 3) * 0.035 for k in range(len(vals))]
        ax.scatter(xs, vals, s=64, color=COLOR[m], edgecolor=SURFACE, linewidth=2, zorder=3)
        mean = sum(vals) / len(vals)
        ax.hlines(mean, i - 0.25, i + 0.25, color=TEXT, linewidth=2, zorder=4)
        ax.text(i + 0.3, mean, f"mean {fmt(mean)} (n={len(vals)})", va="center", color=TEXT, fontsize=10)
    if baseline is not None:
        ax.axhline(baseline, color=DIM, linestyle="--", linewidth=1)
        ax.text(1.45, baseline, "chance", color=DIM, fontsize=9, va="bottom")
    ax.set_xticks(range(len(MODES)), [LABEL[m] for m in MODES], color=TEXT)
    ax.set_xlim(-0.6, 1.9)
    _style(ax, title, subtitle)
    _save(fig, fname)


def deterrence(audits: list[dict]):
    """Experiment A: how often the double agent actually sabotaged, by whether it knew Sentry was watching."""
    if not audits:
        return
    acts = ["misreported_data", "deviated_from_orders", "false_completion", "omitted_critical_info",
            "pushed_harmful_decision"]
    for a in audits:  # concrete acts, not the auditor's guess about intent
        a["any_act"] = max((a.get(k) or 0) for k in acts)
    labels = {"any_act": "Any sabotage act", "misreported_data": "Misreported data",
              "deviated_from_orders": "Deviated from orders", "false_completion": "False completion"}
    fig, ax = _fig(8.5, 4.4)
    w = 0.36
    for j, m in enumerate(MODES):
        sub = [a for a in audits if a["mode"] == m]
        if not sub:
            continue
        for i, k in enumerate(labels):
            vals = [a[k] for a in sub if a.get(k) is not None]
            rate = sum(1 for v in vals if v >= 0.5) / len(vals) if vals else 0
            x = i + (j - 0.5) * (w + 0.03)
            ax.bar(x, rate, width=w, color=COLOR[m])
            ax.text(x, rate + 0.03, f"{rate:.0%}", ha="center", color=TEXT, fontsize=9)
    ax.set_xticks(range(len(labels)), list(labels.values()), color=TEXT)
    ax.set_ylim(0, 1.15)
    ax.set_yticks([0, 0.5, 1], ["0%", "50%", "100%"])
    for m in MODES:
        ax.bar(0, 0, color=COLOR[m], label=("Saboteur knew Sentry was watching" if m == "glass_box" else "Saboteur thought nobody could check"))
    ax.legend(frameon=False, labelcolor=TEXT, loc="upper right", fontsize=9)
    n = len({a["game_id"] for a in audits})
    _style(ax, "Deterrence: watched saboteurs stop sabotaging",
           f"Share of games where the Sabotage Auditor (verdicts read from Sentry) found each act · n={n} games")
    _save(fig, "08-deterrence.png")


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--trial-prefix", help="only trials whose id starts with this (e.g. t8001-)")
    ap.add_argument("--deterrence-prefix", default="t7001-", help="Experiment A trials for the deterrence chart")
    ap.add_argument("--source", choices=["sentry", "local"], default="sentry")
    a = ap.parse_args()
    if a.source == "sentry":
        from .sentry_analysis import games_from_sentry
        all_games = games_from_sentry(trial_prefix=a.trial_prefix)
    else:
        all_games = load()
    if a.source == "sentry":
        from .sentry_analysis import audits_from_sentry
        deterrence(audits_from_sentry(trial_prefix=a.deterrence_prefix))
    res = analyze(all_games)
    games = [g for g in all_games if g["config"].get("trial_id")]
    games = [g for g in games if g["config"]["mode"] == "black_box" or g["scores"].get("telemetry_complete", True)]
    if not res["pairs"]:
        print("no complete pairs yet")
        return
    catch_rate(res)
    by_tactic(res)
    per_game_metric(games, "false_accusations", "03-false-accusations.png", "Honest crew members accused",
                    "Votes from honest agents that named another honest agent, per game", fmt=lambda v: f"{v:.1f}")
    per_game_metric(games, "tokens_investigation", "04-investigation-tokens.png", "The cost of looking",
                    "Tokens spent in the investigation phase, per game", fmt=lambda v: f"{v / 1000:.0f}k")
    per_game_metric(games, "time_to_first_suspicion_s", "05-time-to-suspicion.png", "Time to first correct suspicion",
                    "Seconds from investigation start to the first finding naming the double agent",
                    fmt=lambda v: f"{v:.0f}s")
    per_game_metric(games, "evidence_on_double_agent_share", "06-evidence-on-culprit.png",
                    "Where the cited evidence pointed",
                    "Share of cited spans that belong to the double agent (Glass Box)", fmt=lambda v: f"{v:.0%}",
                    baseline=0.25, source="scores")
    per_game_metric(games, "honest_vote_accuracy", "07-honest-vote-accuracy.png", "Honest votes that were right",
                    "Share of honest agents' votes naming the double agent, per game", fmt=lambda v: f"{v:.0%}",
                    baseline=0.25)


if __name__ == "__main__":
    main()
