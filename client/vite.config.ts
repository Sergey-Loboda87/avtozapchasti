import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const API_TARGET = process.env.VITE_API_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'favicon.svg'],
      manifest: {
        name: 'АвтоЗапчасти — подбор и магазин',
        short_name: 'АвтоЗапчасти',
        description: 'Интернет-магазин автозапчастей: подбор по VIN и по марке/модели/модификации',
        lang: 'ru',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#0f4c81',
        background_color: '#ffffff',
        categories: ['shopping', 'business'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Кэшируем только публичные GET-запросы каталога (без персональных данных)
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              /^\/api\/(products|categories|brands|catalog|selection\/mods)(\/|\?|$)/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-public-v1',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 150, maxAgeSeconds: 7 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Типовые фотографии видов запчастей: кэшируем на устройстве (CacheFirst) для быстрого каталога и офлайна
            urlPattern: ({ url, request }) =>
              request.method === 'GET' && (url.pathname.startsWith('/images/parts/') || url.pathname.startsWith('/uploads/')),
            handler: 'CacheFirst',
            options: {
              cacheName: 'part-images-v1',
              expiration: { maxEntries: 150, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: true }, '/uploads': { target: API_TARGET, changeOrigin: true } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: true }, '/uploads': { target: API_TARGET, changeOrigin: true } },
  },
});
