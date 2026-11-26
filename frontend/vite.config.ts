import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = resolve(import.meta.dirname, '..')
const tokenPath = resolve(root, 'storage', 'app_token.txt')
const backend = process.env.BACKEND_URL ?? 'http://127.0.0.1:8000'

// The local access token is injected here, server-side, so it never reaches
// browser JavaScript. Read per request so the backend can start after Vite.
function localToken(): string {
  if (process.env.APP_TOKEN) return process.env.APP_TOKEN
  try {
    return readFileSync(tokenPath, 'utf8').trim()
  } catch {
    return ''
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: backend,
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => {
            const token = localToken()
            if (token) proxyReq.setHeader('X-App-Token', token)
          })
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
  },
})