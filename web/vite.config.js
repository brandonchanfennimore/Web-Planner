import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local dev: the bot's web.js listens on localhost:8787. In production Vercel rewrites /api (vercel.json).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': process.env.API ?? 'http://localhost:8787' } }, // API=http://localhost:8788 if WEB_PORT differs
});
