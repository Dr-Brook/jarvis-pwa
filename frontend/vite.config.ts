import { defineConfig } from 'vite';

// JARVIS PWA — Built from CLAUDE.md by RJ - https://itsbrook.com

export default defineConfig({
  server: {
    port: 3003,
    host: true,
    allowedHosts: ['jarvis.100.89.58.6.nip.io', 'jarvis-pwa.100.89.58.6.nip.io', '10.0.0.157', 'localhost'],
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      external: ['openwakeword-wasm'],
    },
  },
  publicDir: 'public',
});