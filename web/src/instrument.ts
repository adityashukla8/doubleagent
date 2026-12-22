// Sentry browser SDK, set up as in https://docs.sentry.io/platforms/javascript/guides/react/
// Imported first in main.tsx. Tracing propagates sentry-trace/baggage to our API (/api/*), so a click,
// the FastAPI request and the agents it starts form one distributed trace.
import * as Sentry from '@sentry/react'

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE === 'production' ? 'production' : 'development',
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({ maskAllText: false, blockAllMedia: false }),
  ],
  tracesSampleRate: 1.0,
  tracePropagationTargets: [/^\//, /^\/api/],
  // The game is fictional and public; replays help us debug the UI during the demo.
  replaysSessionSampleRate: 1.0,
  replaysOnErrorSampleRate: 1.0,
})
