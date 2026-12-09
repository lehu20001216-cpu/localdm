import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

const woffFallbackRe =
  /,\s*url\([^)]*\.woff(?:[?#][^)]*)?\)\s*format\(['"]?woff['"]?\)|url\([^)]*\.woff(?:[?#][^)]*)?\)\s*format\(['"]?woff['"]?\)\s*,\s*/gi

function woff2OnlyFonts() {
  return {
    name: 'woff2-only-fonts',
    apply: 'build' as const,
    transform(code: string, id: string) {
      if (!id.endsWith('.css') || !code.includes('.woff')) return null
      const stripped = code.replace(woffFallbackRe, '')
      return stripped === code ? null : { code: stripped, map: null }
    },
    generateBundle(_options: unknown, bundle: Record<string, { type: string; source?: string | Uint8Array }>) {
      for (const [key, item] of Object.entries(bundle)) {
        if (key.endsWith('.woff')) {
          delete bundle[key]
        } else if (item.type === 'asset' && key.endsWith('.css') && typeof item.source === 'string' && item.source.includes('.woff')) {
          item.source = item.source.replace(woffFallbackRe, '')
        }
      }
    }
  }
}

export default defineConfig({
  base: './',
  server: {
    proxy: {
      '/audio': {
        target: `http://127.0.0.1:${process.env.LOCALDM_PC_WS_PORT || '5189'}`,
        changeOrigin: false,
      },
    },
  },
  plugins: [
    react(),
    tailwind(),
    woff2OnlyFonts(),
    {
      name: 'production-local-csp',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content:
              "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self'; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"
          },
          injectTo: 'head-prepend'
        }
      ]
    }
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx']
  }
})
