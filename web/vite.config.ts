import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  /* In dev the read service and our stored pictures are reached the same way as on the host
     (vercel.json): same-origin paths, rewritten. */
  server: {
    proxy: {
      '/api/read': {
        target: 'https://read-production-a6c0.up.railway.app',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/read/, ''),
      },
      /* The member services, through the live app's own forwarder (see vercel.json). */
      '/api/social': { target: 'https://insidor.app', changeOrigin: true },
      '/api/trade': { target: 'https://insidor.app', changeOrigin: true },
      '/api/notify': { target: 'https://insidor.app', changeOrigin: true },
      '/pics': {
        target: 'https://pub-4a48d947a0584b948f54f35aea911c13.r2.dev',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/pics/, ''),
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      /* Sign-in is the phone app's own package, read from the repository beside this folder, so
         both apps sign people in with one piece of code. Its type-only imports reach contracts/. */
      '@insidor/wallet-embedded': path.resolve(import.meta.dirname, '../wallet-embedded/src'),
      '@insidor/contracts': path.resolve(import.meta.dirname, '../contracts/src'),
      /* The phone app's own QR encoder (tested there against an independent one), so both apps draw the same code. */
      '@insidor/qr': path.resolve(import.meta.dirname, '../mobile/src/features/portfolio/qr.ts'),
    },
    /* That package lives outside this folder and has no packages of its own installed here:
       what it imports is taken from this folder's node_modules. */
    dedupe: ['react', 'react-dom', '@privy-io/react-auth'],
  },
})
