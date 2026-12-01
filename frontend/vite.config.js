import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const backendTarget = process.env.VITE_BACKEND_URL || 'http://localhost:5000'
if (!process.env.VITE_SHOW_MODE && process.env.ARENA_SHOW_MODE) {
  process.env.VITE_SHOW_MODE = process.env.ARENA_SHOW_MODE
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/uploads': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/hubs': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
        ws: true,
      },
    },
    watch: {
      // Ignora uploads e temporários para prevenir colisões do Chokidar
      ignored: ['**/public/uploads/**', '**/uploads/**'],
    },
  },
})
