import { defineConfig, normalizePath } from 'vite'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const revision = (process.env.BUILD_REVISION || (() => {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() }
  catch { return 'unknown' }
})()).trim()
const builtAt = new Date().toISOString()
const sourceDir = normalizePath(fileURLToPath(new URL('./src/', import.meta.url)))
const sharedLayout = sourceDir + 'workspaceLayout.css'

export default defineConfig({
  css: {
    postcss: {
      plugins: [{
        postcssPlugin: 'archhub-shared-fonts',
        Declaration(declaration) {
          const property = declaration.prop.toLowerCase()
          if (property !== 'font-family' && property !== 'font') return
          const file = normalizePath(declaration.source?.input.file ?? '')
          if (!file.startsWith(sourceDir) || file === sharedLayout) return
          if (declaration.value === 'inherit' || /^var\(--hub-[\w-]+\)$/.test(declaration.value)) return
          throw declaration.error('Use inherit or a shared typography token from workspaceLayout.css.')
        },
      }],
    },
  },
  plugins: [
    react(),
    {
      name: 'architecture-build-info',
      configureServer(server) {
        server.middlewares.use('/build-info.json', (_req, res) => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ revision, builtAt, application: 'Architecture Hub frontend' }))
        })
      },
      writeBundle: {
        order: 'post',
        handler(options, bundle) {
          // Vite can rewrite CSS/JS late during generation. Fingerprint only
          // the files already written to disk, not earlier bundle source.
          if(!options.dir)throw new Error('Expected a frontend output directory')
          const assets=Object.values(bundle).filter(entry=>/^assets\/[^/]+\.(js|css)$/.test(entry.fileName)).map(entry=>{
            const bytes=readFileSync(resolve(options.dir!,entry.fileName))
            return {path:'/'+entry.fileName,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
          }).sort((a,b)=>a.path.localeCompare(b.path))
          writeFileSync(resolve(options.dir,'build-info.json'),JSON.stringify({revision,builtAt,application:'Architecture Hub frontend',assets}))
        },
      },
    },
  ],
  define: {
    __BUILD_REVISION__: JSON.stringify(revision),
    __BUILD_TIME__: JSON.stringify(builtAt),
  },
  server: {
    proxy: {
      '/api': { target: process.env.VITE_API_TARGET || 'http://127.0.0.1:8001', changeOrigin: true },
    },
  },
})
