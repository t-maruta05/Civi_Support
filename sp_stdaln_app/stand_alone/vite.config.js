import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'app-icon.svg',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'icons/civilization/anvil-impact.svg',
        'icons/civilization/capitol.svg',
        'icons/civilization/crossed-swords.svg',
        'icons/civilization/hammer-nails.svg',
        'icons/civilization/laurel-crown.svg',
        'icons/civilization/old-wagon.svg',
        'icons/civilization/rally-the-troops.svg',
        'icons/civilization/trade.svg',
        'icons/civilization/village.svg',
        'icons/civilization/walking-boot.svg',
      ],
      manifest: {
        id: '/',
        name: 'Civilization Counter',
        short_name: 'Civilization',
        description: 'Offline Civilization board game counter',
        lang: 'ja',
        theme_color: '#1b2430',
        background_color: '#141b24',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
})
