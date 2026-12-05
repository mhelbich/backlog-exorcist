import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFetchHttpClient } from '../src/node/index.ts'

describe('createFetchHttpClient', () => {
  let server: Server
  let base: string

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/json') res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
      else if (req.url === '/html') res.writeHead(403).end('<html>Forbidden</html>')
      else res.writeHead(204).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(() => new Promise<void>((resolve) => server.close(() => { resolve() })))

  it('parses JSON bodies and passes through status codes', async () => {
    const http = createFetchHttpClient()
    await expect(http.get(`${base}/json`)).resolves.toEqual({ status: 200, body: { ok: true } })
    await expect(http.get(`${base}/html`)).resolves.toEqual({ status: 403, body: null })
    await expect(http.get(`${base}/empty`)).resolves.toEqual({ status: 204, body: null })
  })
})
