import type { ClientAppLogo } from '../domain/logo.ts'
import type { ClientOwnership } from '../domain/ownership.ts'
import type { ClientApp, SteamClientCollection, SteamClientState, SteamClientStatus } from '../domain/steam-client.ts'
import type { Clock, HttpClient, HttpResponse, KeyValueStorage, SteamClientBridge } from '../ports.ts'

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

/**
 * In-memory Steam client. Behaves like the real one where it matters for sync: hiding is a set,
 * adding to a missing collection creates a static one. `ignore` simulates apps Steam silently drops.
 */
export class FakeSteamClientBridge implements SteamClientBridge {
  statusValue: SteamClientStatus = { kind: 'ready' }
  readonly hidden = new Set<number>()
  collections: SteamClientCollection[] = []
  readonly ignore = new Set<number>()
  apps: ClientApp[] = []
  /** The store country the client reports; null like a client that doesn't say. */
  country: string | null = null
  /** Apps the client knows by ID but doesn't list; returned only when asked for. */
  unlisted: ClientApp[] = []
  readonly calls: string[] = []
  #nextId = 1
  #statuses: SteamClientStatus[] = []

  status(): Promise<SteamClientStatus> {
    const next = this.#statuses.shift()
    if (next) this.statusValue = next
    return Promise.resolve(this.statusValue)
  }

  readState(extraAppIds: readonly number[] = []): Promise<SteamClientState> {
    this.calls.push('readState')
    const extra = this.unlisted.filter((a) => extraAppIds.includes(a.appId))
    return Promise.resolve({
      hidden: [...this.hidden],
      collections: this.collections.map((c) => ({ ...c })),
      apps: [...this.apps, ...extra],
      country: this.country,
    })
  }

  /** License flags by app ID; an app without an entry has no details. */
  readonly ownershipFlags = new Map<number, Omit<ClientOwnership, 'appId'>>()

  ownership(appIds: readonly number[]): Promise<ClientOwnership[]> {
    this.calls.push(`ownership(${appIds.join(',')})`)
    if (this.statusValue.kind !== 'ready') return Promise.reject(new Error('Steam is not running in debug mode.'))
    return Promise.resolve(appIds.flatMap((appId) => {
      const o = this.ownershipFlags.get(appId)
      return o ? [{ appId, ...o }] : []
    }))
  }

  /** Logos by app ID; an app without an entry has none. */
  readonly logos = new Map<number, ClientAppLogo>()

  appLogo(appId: number): Promise<ClientAppLogo | null> {
    this.calls.push(`appLogo(${appId})`)
    if (this.statusValue.kind !== 'ready') return Promise.reject(new Error('Steam is not running in debug mode.'))
    return Promise.resolve(this.logos.get(appId) ?? null)
  }

  setHidden(appIds: readonly number[], hidden: boolean): Promise<void> {
    this.calls.push(`setHidden(${appIds.join(',')}, ${hidden})`)
    for (const id of appIds) {
      if (this.ignore.has(id)) continue
      if (hidden) this.hidden.add(id)
      else this.hidden.delete(id)
    }
    return Promise.resolve()
  }

  addToCollection(name: string, appIds: readonly number[]): Promise<void> {
    this.calls.push(`addToCollection(${name}, ${appIds.join(',')})`)
    let target = this.collections.find((c) => c.id.startsWith('uc-') && c.name === name && !c.dynamic && c.editable)
    if (!target) {
      target = { id: `uc-fake${this.#nextId++}`, name, dynamic: false, editable: true, appIds: [] }
      this.collections.push(target)
    }
    const add = appIds.filter((id) => !this.ignore.has(id) && !target.appIds.includes(id))
    this.collections = this.collections.map((c) => (c === target ? { ...c, appIds: [...c.appIds, ...add] } : c))
    return Promise.resolve()
  }

  removeFromCollection(name: string, appIds: readonly number[]): Promise<void> {
    this.calls.push(`removeFromCollection(${name}, ${appIds.join(',')})`)
    const target = this.collections.find((c) => c.id.startsWith('uc-') && c.name === name && !c.dynamic && c.editable)
    if (!target) return Promise.resolve()
    const drop = new Set(appIds.filter((id) => !this.ignore.has(id)))
    this.collections = this.collections.map((c) => (c === target ? { ...c, appIds: c.appIds.filter((id) => !drop.has(id)) } : c))
    return Promise.resolve()
  }

  createCollection(name: string): Promise<void> {
    this.calls.push(`createCollection(${name})`)
    const writable = this.collections.some((c) => c.id.startsWith('uc-') && c.name === name && !c.dynamic && c.editable)
    if (!writable) this.collections.push({ id: `uc-fake${this.#nextId++}`, name, dynamic: false, editable: true, appIds: [] })
    return Promise.resolve()
  }

  renameCollection(id: string, name: string): Promise<void> {
    this.calls.push(`renameCollection(${id}, ${name})`)
    this.collections = this.collections.map((c) => (c.id === id ? { ...c, name } : c))
    return Promise.resolve()
  }

  deleteCollection(id: string): Promise<void> {
    this.calls.push(`deleteCollection(${id})`)
    this.collections = this.collections.filter((c) => c.id !== id)
    return Promise.resolve()
  }

  /**
   * What status() reports after a restart, one per call; the last one sticks. Empty: ready in
   * debug mode, unavailable otherwise.
   */
  afterRestart: SteamClientStatus[] = []

  restart(debug: boolean): Promise<void> {
    this.calls.push(`restart(${debug})`)
    this.#statuses = this.afterRestart.length > 0 ? [...this.afterRestart] : [debug ? { kind: 'ready' } : { kind: 'unavailable' }]
    return Promise.resolve()
  }
}
