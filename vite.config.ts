import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Local api service (api/server.js): admin user management, email codes and signed applications
      '/api/admin': { target: process.env.API_DEV_URL || 'http://localhost:8787', changeOrigin: true },
      '/api/otp': { target: process.env.API_DEV_URL || 'http://localhost:8787', changeOrigin: true },
      '/api/applications': { target: process.env.API_DEV_URL || 'http://localhost:8787', changeOrigin: true },
      '/api/entrance': { target: process.env.API_DEV_URL || 'http://localhost:8787', changeOrigin: true },
      '/api/kep': { target: process.env.API_DEV_URL || 'http://localhost:8787', changeOrigin: true },
      '/api/tts': {
        target: 'https://translate.google.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/tts/, '/translate_tts'),
        headers: {
          'Referer': 'https://translate.google.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      }
    }
  }
})
