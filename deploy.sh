#!/usr/bin/env bash
# Deploy Double Agent to Cloud Run (replays + live Sentry panels). Run from the repo root.
# Needs, for the deploying identity: Artifact Registry admin (first run creates the repo), Cloud Build editor,
# Secret Manager admin, Cloud Run admin, and Service Account User on the runtime service account.
set -euo pipefail
P=${PROJECT:-kagglepilot-9f7576}; R=${REGION:-asia-south1}; REPO=double-agent; REL=$(git rev-parse --short HEAD 2>/dev/null || date +%s)
set -a; source .env; set +a
gcloud artifacts repositories describe $REPO --location $R --project $P >/dev/null 2>&1 || \
  gcloud artifacts repositories create $REPO --repository-format docker --location $R --project $P
gcloud secrets describe sentry-read-token --project $P >/dev/null 2>&1 || \
  gcloud secrets create sentry-read-token --replication-policy automatic --project $P
printf '%s' "$SENTRY_READ_TOKEN" | gcloud secrets versions add sentry-read-token --data-file=- --project $P
gcloud builds submit --config cloudbuild.yaml --project $P --substitutions=_VITE_SENTRY_DSN=$VITE_SENTRY_DSN,_RELEASE=$REL
gcloud run deploy double-agent --project $P --region $R \
  --image $R-docker.pkg.dev/$P/$REPO/double-agent:$REL \
  --allow-unauthenticated --port 8080 --memory 1Gi \
  --set-env-vars SENTRY_DSN=$SENTRY_DSN,SENTRY_ORG=$SENTRY_ORG,SENTRY_ENVIRONMENT=production,SENTRY_RELEASE=double-agent@$REL \
  --set-secrets SENTRY_READ_TOKEN=sentry-read-token:latest
