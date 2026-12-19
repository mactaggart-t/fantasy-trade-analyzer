import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/sleeper': {
        target: 'https://api.sleeper.app/v1',
        changeOrigin: true,
        rewrite: (path) => path.replace('/api/sleeper', ''),
      },
    },
  },
})
