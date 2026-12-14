// Serves the generated demo (.output-demo/public) for the end-to-end tests: static files, and the
// app's index.html for every route the files don't cover (a client-only app).
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../.output-demo/public/', import.meta.url))
const PORT = Number(process.env['PORT'] ?? 3212)
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)).replace(/^([\\/])+/, '')
  const file = join(ROOT, path)
  const send = (body: Buffer, type: string) => {
    response.writeHead(200, { 'content-type': type })
    response.end(body)
  }
  readFile(file.startsWith(ROOT) && extname(file) !== '' ? file : join(ROOT, 'index.html'))
    .then((body) => { send(body, TYPES[extname(file)] ?? 'text/html; charset=utf-8'); })
    .catch(() => readFile(join(ROOT, 'index.html')).then((body) => { send(body, TYPES['.html'] ?? 'text/html'); }))
    .catch(() => {
      response.writeHead(404)
      response.end('Not found. Build the demo first: pnpm --filter @backlog-exorcist/desktop e2e')
    })
}).listen(PORT, '127.0.0.1', () => { console.log(`Demo on http://127.0.0.1:${PORT}`); })
