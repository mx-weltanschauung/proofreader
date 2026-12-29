import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Второй бэкенд из worktree (замер, приёмка) живёт на своём порту.
const apiTarget = process.env.API_TARGET ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [react()],
  build: {
    // Сохраняем набор целевых браузеров из Vite 5.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    assetsInlineLimit: (file) =>
      /[\\/]src[\\/]i18n[\\/]locales[\\/]/.test(file) ? false : undefined,
  },
  server: {
    port: 3100,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/uploads': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
})
