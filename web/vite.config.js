import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local dev: the bot's web.js listens on localhost:8787. In production Vercel rewrites /api (vercel.json).
// '@' = this folder, the import root BoardUI components use (@/components, @/utils, @/styles).
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  server: { proxy: { '/api': process.env.API ?? 'http://localhost:8787' } }, // API=http://localhost:8788 if WEB_PORT differs
});
