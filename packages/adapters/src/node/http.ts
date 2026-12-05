import type { HttpClient, HttpResponse } from '@backlog-exorcist/core'

export interface FetchHttpClientOptions {
  readonly timeoutMs?: number
  readonly userAgent?: string
}

/** HttpClient on top of the global fetch (Node 18+). */
export function createFetchHttpClient({ timeoutMs = 20_000, userAgent = 'backlog-exorcist' }: FetchHttpClientOptions = {}): HttpClient {
  return {
    async get(url, init): Promise<HttpResponse> {
      const signals = [AbortSignal.timeout(timeoutMs), ...(init?.signal ? [init.signal] : [])]
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': userAgent },
        signal: AbortSignal.any(signals),
      })
      const text = await res.text()
      return { status: res.status, body: parseJson(text) }
    },
  }
}

function parseJson(text: string): unknown {
  if (text.trim() === '') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}
