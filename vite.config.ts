import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const hmrHost = env.VITE_HMR_HOST
  if (mode === 'demo' && !env.VITE_API_BASE_URL) {
    throw new Error('Set VITE_API_BASE_URL to the demo API before starting WICARS in demo mode.')
  }
  const apiTarget = mode === 'demo' ? env.VITE_API_BASE_URL : 'http://127.0.0.1:8000'

  return {
    plugins: [react()],
    // Loaded only through dynamic import(), so the dev server would otherwise discover them mid-session,
    // re-bundle, and fail the in-flight import with "504 Outdated Optimize Dep".
    optimizeDeps: {
      include: ['jspdf', 'jspdf-autotable', 'pusher-js', 'papaparse', 'read-excel-file/browser', 'mammoth', 'pdfjs-dist'],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/react-router-dom/')) return 'react-vendor';
            if (id.includes('node_modules/@tanstack/react-table/')) return 'table-vendor';
            if (id.includes('node_modules/axios/') || id.includes('node_modules/react-joyride/') || id.includes('node_modules/@floating-ui/')) return 'utility-vendor';
            return undefined;
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      allowedHosts: [
        '18933xwt-5173.asse.devtunnels.ms',
        '18933xwt-8000.asse.devtunnels.ms',
      ],
      hmr: hmrHost ? {
        protocol: 'wss',
        host: hmrHost,
        clientPort: 443,
      } : undefined,
      proxy: /^https?:\/\//.test(apiTarget) ? {
        '/api': {
          target: new URL(apiTarget).origin,
          changeOrigin: true,
          // Forward the browser's IP (X-Forwarded-For) so Laravel sees the real client when
          // TRUSTED_PROXIES includes 127.0.0.1 — e.g. when testing through a public tunnel.
          xfwd: true,
        },
      } : undefined,
    },
  }
})
