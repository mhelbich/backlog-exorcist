import type { Clock, HttpClient, HttpResponse, KeyValueStorage } from '../ports.ts'

/** In-memory storage for tests and previews. */
export class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>()

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.data.get(key) ?? null)
  }

  set(key: string, value: string): Promise<void> {
    this.data.set(key, value)
    return Promise.resolve()
  }

  delete(key: string): Promise<void> {
    this.data.delete(key)
    return Promise.resolve()
  }
}

export type FakeRoute = (url: URL) => HttpResponse | undefined

/** HttpClient that answers from route handlers and records every requested URL. */
export class FakeHttpClient implements HttpClient {
  readonly requests: URL[] = []

  readonly #routes: FakeRoute[]

  constructor(routes: FakeRoute[] = []) {
    this.#routes = routes
  }

  on(route: FakeRoute): this {
    this.#routes.push(route)
    return this
  }

  get(url: string): Promise<HttpResponse> {
    const parsed = new URL(url)
    this.requests.push(parsed)
    for (const route of this.#routes) {
      const res = route(parsed)
      if (res) return Promise.resolve(res)
    }
    return Promise.resolve({ status: 404, body: null })
  }
}

export function fixedClock(iso: string): Clock {
  return { now: () => new Date(iso) }
}
