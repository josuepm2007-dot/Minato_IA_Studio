import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('/firebase/') || id.includes('/@firebase/')) {
            return 'vendor-firebase';
          }
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('/lucide-react/')) {
            return 'vendor-icons';
          }
          if (id.includes('/diff/')) {
            return 'vendor-diff';
          }
        },
      },
    },
  },
  server: {
    // Fase 3 (2026-12-27): loopback por defecto, como el listen de
    // server.ts. allowedHosts espeja createHostAllowlistGuard
    // (server/security.ts): local + dominios de preview gestionados
    // (AI Studio / Cloud Run / Firebase), sin comodín total.
    host: '127.0.0.1',
    port: 3000,
    allowedHosts: [
      'localhost',
      '127.0.0.1',
      '.run.app',
      '.usercontent.goog',
      '.web.app',
      '.firebaseapp.com',
    ],
    hmr: false,
  },
});
