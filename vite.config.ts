import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // 'prompt': a new version is applied only when the user taps "Update" (see UpdatePrompt),
      // so an automatic reload can never wipe a half-built cart.
      registerType: 'prompt',
      includeAssets: ['pharmacy-icon.svg', 'mask-icon.svg', 'apple-touch-icon.png'],
      devOptions: {
        enabled: false,
      },
      manifest: {
        name: 'MEDISOL Pharmacy',
        short_name: 'MEDISOL',
        description: 'Offline-first pharmacy management system',
        lang: 'ar',
        dir: 'rtl',
        start_url: '/',
        scope: '/',
        theme_color: '#0d493a',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        // PNG icons are required for installability on Android and for iOS home-screen icons.
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'pharmacy-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
        ]
      },
      workbox: {
        // The bundled drug catalog is precached so it is available offline right after install.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}', 'catalog/*.bin'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
  test: {
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
  },
});
