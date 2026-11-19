import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The API lives on :3000 under /api/v1. Proxying keeps the browser same-origin,
// so the httpOnly refresh-token cookie (sameSite=strict) works in development.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000', changeOrigin: true },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
