import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  let manifestData: {
    appName?: string;
    versionName?: string;
    versionCode?: number;
    updatedAt?: string;
    history?: Array<{ summary?: string; changes?: string[] }>;
  } = {};
  const versionJsonPath = path.resolve(__dirname, 'version.json');
  const pkgJsonPath = path.resolve(__dirname, 'package.json');
  try {
    if (fs.existsSync(versionJsonPath)) {
      manifestData = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
    } else if (fs.existsSync(pkgJsonPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { version?: string };
      manifestData = { versionName: pkg.version, versionCode: 1 };
    }
  } catch {
    // fallback to defaults below
  }

  const novaAppVersion =
    (process.env.VITE_NOVA_VERSION_NAME || '').trim() ||
    (typeof manifestData.versionName === 'string' && manifestData.versionName.trim()) ||
    '1.1.0';
  const envCode = Number(process.env.VITE_NOVA_VERSION_CODE || 0);
  const novaVersionCode =
    Number.isInteger(envCode) && envCode >= 1
      ? envCode
      : typeof manifestData.versionCode === 'number' && manifestData.versionCode >= 1
        ? manifestData.versionCode
        : 2;
  const novaBuildTime = new Date().toISOString();

  return {
    define: {
      __NOVA_APP_VERSION__: JSON.stringify(novaAppVersion),
      __NOVA_VERSION_CODE__: JSON.stringify(novaVersionCode),
      __NOVA_BUILD_TIME__: JSON.stringify(novaBuildTime),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'NOVA AI',
          short_name: 'NOVA',
          description: 'Intelligenza artificiale personale con memoria semantica, laboratorio codice, studio foto e voce bidirezionale.',
          theme_color: '#0B0F19',
          background_color: '#0B0F19',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          lang: 'it',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,webp,woff,woff2,webmanifest}'],
          globIgnores: ['**/assets/aistudio/**', '**/*.map'],
          dontCacheBustURLsMatching: /-[a-zA-Z0-9_-]{8,}\.(?:js|css)$/,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/slots\//, /^\/__\//, /^\/github\//, /^\/nova-version\.json$/],
          runtimeCaching: [
            {
              urlPattern: ({url}) =>
                url.pathname.startsWith('/api/') ||
                url.pathname.startsWith('/ws/') ||
                url.pathname.startsWith('/__/') ||
                url.pathname.startsWith('/github/') ||
                url.pathname === '/nova-version.json',
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/(?:identitytoolkit|securetoken|firestore)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'nova-google-fonts-css-v1',
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'nova-google-fonts-bin-v1',
                expiration: {
                  maxEntries: 24,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({request, sameOrigin, url}) =>
                sameOrigin &&
                !url.pathname.startsWith('/assets/aistudio/') &&
                (request.destination === 'script' ||
                  request.destination === 'style' ||
                  request.destination === 'image' ||
                  request.destination === 'font' ||
                  url.pathname.endsWith('/manifest.webmanifest')),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'nova-core-static-v1',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ and emits live nova-version.json metadata for Web/PWA checks.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          if (fs.existsSync(distDir)) {
            const latest = manifestData.history?.[0];
            fs.writeFileSync(
              path.resolve(distDir, 'nova-version.json'),
              JSON.stringify(
                {
                  ok: true,
                  appName: manifestData.appName || 'NOVA AI',
                  versionName: novaAppVersion,
                  versionCode: novaVersionCode,
                  devVersionName: novaAppVersion,
                  devVersionCode: novaVersionCode,
                  updatedAt: manifestData.updatedAt || novaBuildTime,
                  buildTime: novaBuildTime,
                  changelogSummary: latest?.summary || null,
                  changes: latest?.changes || [],
                },
                null,
                2
              ) + '\n',
              'utf8'
            );
          }
        },
      },
    ],
    build: {
      chunkSizeWarningLimit: 750,
      cssCodeSplit: true,
      assetsInlineLimit: 4096,
      rolldownOptions: {
        output: {
          manualChunks(id: string): string | undefined {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) {
              return 'vendor-react';
            }
            if (id.includes('/@firebase/firestore') || id.includes('/firebase/firestore')) {
              return 'vendor-firestore';
            }
            if (id.includes('/@firebase/') || id.includes('/firebase/')) {
              return 'vendor-firebase-core';
            }
            if (id.includes('/lucide-react/') || id.includes('/motion/') || id.includes('/framer-motion/')) {
              return 'vendor-ui';
            }
            if (id.includes('/jspdf/') || id.includes('/jszip/') || id.includes('/html2canvas/')) {
              return 'vendor-export';
            }
            return 'vendor-misc';
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
