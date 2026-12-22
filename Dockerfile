# Double Agent on Cloud Run: FastAPI API + built React UI + recorded games for replay.
# Live games in the cloud need DOUBLE_AGENT_BACKEND=anthropic and ANTHROPIC_API_KEY (a personal Claude plan
# login must not serve other people's requests). Sentry reads use SENTRY_READ_TOKEN (read-only integration).

FROM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
ARG VITE_SENTRY_DSN
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
RUN npx vite build --emptyOutDir

FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project --no-dev
COPY src/ src/
RUN uv sync --frozen --no-dev
COPY --from=web /web/dist web/dist
COPY runs/ runs/
ARG SENTRY_RELEASE
ENV SENTRY_RELEASE=$SENTRY_RELEASE DOUBLE_AGENT_BACKEND=anthropic SENTRY_TRACES_SAMPLE_RATE=1.0
EXPOSE 8080
CMD ["uv", "run", "--no-dev", "uvicorn", "double_agent.server:app", "--host", "0.0.0.0", "--port", "8080"]
