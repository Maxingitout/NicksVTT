import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    allowedHosts: ['vtt.nicks-vtt.com', 'localhost', '127.0.0.1'],
    proxy: {
      '/api': process.env.VITE_PROXY_TARGET || 'http://localhost:3000',
      '/uploads': process.env.VITE_PROXY_TARGET || 'http://localhost:3000'
    }
  }
});
