import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Standalone PSEO Agent frontend — builds and runs independently of the old
// Landing Page Builder client (formerly client/, now removed). Dev-time /api proxy points at the
// same existing Express backend (server/), unchanged and running on its
// existing port — this app never spins up its own backend. In production,
// where this frontend may be deployed to a different origin than the API
// (Hostinger/Vercel/Amplify/etc.), api.js instead reads VITE_API_BASE_URL to
// build absolute request URLs — see .env.example.
export default defineConfig({
  // VITE_BASE_PATH set only for the embedded (dist-embed) build — see
  // .github/workflows/deploy.yml. Unset for the standalone pseo.b2botix.ai
  // build, which keeps its existing root-relative asset URLs unchanged.
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
