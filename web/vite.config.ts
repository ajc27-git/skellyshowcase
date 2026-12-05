import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative base so the built app can be served from a GitHub Pages subpath.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173 },
  build: { outDir: 'dist', sourcemap: true },
})
