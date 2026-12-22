"""Sentry setup. Import this module before anything that builds a Pydantic AI agent.

Follows Sentry's bundled setup checklist (sentry_sdk/SETUP_CHECKLIST.md) and the
official sample getsentry/sentry-agent-tracing-examples/examples/chat/python-pydantic-ai:
Sentry patches ``Agent.__init__``, so agents must be created after ``sentry_sdk.init``.

What is on:
- Errors (required).
- Tracing at 100% locally. Experiment runs need every trace, so the rate stays 1.0
  unless SENTRY_TRACES_SAMPLE_RATE says otherwise.
- AI monitoring: the Pydantic AI integration is enabled automatically and records
  agent runs, model calls and tool calls, including prompts and replies (the SDK 3.x
  default, kept on purpose: the game is fictional and the traces are the evidence).
- Logs: game events go through the standard ``logging`` module via LoggingIntegration.
- Metrics: experiment outcomes via ``sentry_sdk.metrics`` (see game.py).
"""

from __future__ import annotations

import logging
import os
import subprocess

import sentry_sdk
from dotenv import load_dotenv
from sentry_sdk.integrations.logging import LoggingIntegration

load_dotenv()
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")  # observability here is Sentry


def _release() -> str | None:
    if os.environ.get("SENTRY_RELEASE"):
        return os.environ["SENTRY_RELEASE"]
    try:
        sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, timeout=2).stdout.strip()
        return f"double-agent@{sha}" if sha else None
    except Exception:
        return None


# Cloud Run sets K_SERVICE; that is the existing signal for "deployed".
IS_PRODUCTION = bool(os.environ.get("K_SERVICE"))

sentry_sdk.init(
    dsn=os.environ.get("SENTRY_DSN"),
    environment=os.environ.get("SENTRY_ENVIRONMENT", "production" if IS_PRODUCTION else "development"),
    release=_release(),
    traces_sample_rate=float(os.environ.get("SENTRY_TRACES_SAMPLE_RATE", "1.0")),
    integrations=[LoggingIntegration(level=logging.INFO, event_level=logging.ERROR)],
    _experiments={"agent_setup_complete": True},
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
# uvicorn's access log carries client IPs and adds noise (Sentry's sample keeps it at WARNING too).
for noisy in ("httpx", "httpx2", "httpcore", "anthropic", "urllib3", "claude_agent_sdk", "uvicorn.access"):
    logging.getLogger(noisy).setLevel(logging.WARNING)
