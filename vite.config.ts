import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const target = 'http://127.0.0.1:4100'
const demo = (name: string) => fileURLToPath(new URL(`./web/src/demo/${name}.ts`, import.meta.url))
export default defineConfig(({ mode }) => ({
  root: 'web',
  plugins: [react()],
  resolve: { alias: mode === 'demo' ? [
    { find: /^node:(crypto|net)$/, replacement: demo('node') },
    { find: /^\.\/fonts\.ts$/, replacement: demo('fonts') },
  ] : [] },
  worker: { format: 'es' },
  build: { outDir: mode === 'demo' ? '../dist-demo' : '../dist', emptyOutDir: true },
  server: { proxy: { '/api': target, '^/i/': target } },
}))
