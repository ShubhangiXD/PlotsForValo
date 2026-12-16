import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      input: [
        fileURLToPath(new URL('./index.html', import.meta.url)),
        fileURLToPath(new URL('./map-analytics.html', import.meta.url)),
        fileURLToPath(new URL('./players.html', import.meta.url)),
        fileURLToPath(new URL('./compare.html', import.meta.url)),
      ],
    },
  },
})
