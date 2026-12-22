import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// envDir '..': read VITE_SENTRY_DSN from the repo's .env (only VITE_-prefixed values reach the browser).
export default defineConfig({
  plugins: [react()],
  envDir: '..',
  server: {
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
