import { isSteamId64, type GameImageUrls, type OwnedGame, type SteamId64 } from '../domain/game.ts'
import { isMark, type Mark, type MarkMap } from '../domain/mark.ts'
import type { KeyValueStorage } from '../ports.ts'

export interface LibrarySnapshot {
  readonly steamId: SteamId64
  readonly fetchedAt: Date
  readonly games: readonly OwnedGame[]
}

const KEYS = {
  profile: 'profile.v1',
  snapshot: 'library.snapshot.v1',
  marks: 'library.marks.v1',
  images: 'library.images.v1',
} as const

/** Serializes core state into a KeyValueStorage. Corrupt entries read as "absent" rather than crashing the app. */
export class LibraryRepository {
  readonly #storage: KeyValueStorage

  constructor(storage: KeyValueStorage) {
    this.#storage = storage
  }

  async getSteamId(): Promise<SteamId64 | null> {
    const raw = await this.#storage.get(KEYS.profile)
    const parsed = safeJson(raw)
    const id = isRecord(parsed) ? parsed['steamId'] : undefined
    return typeof id === 'string' && isSteamId64(id) ? id : null
  }

  async setSteamId(steamId: SteamId64): Promise<void> {
    await this.#storage.set(KEYS.profile, JSON.stringify({ steamId }))
  }

  async getSnapshot(): Promise<LibrarySnapshot | null> {
    const parsed = safeJson(await this.#storage.get(KEYS.snapshot))
    if (!isRecord(parsed)) return null
    const { steamId, fetchedAt, games } = parsed
    if (typeof steamId !== 'string' || !isSteamId64(steamId)) return null
    if (typeof fetchedAt !== 'string' || !Array.isArray(games)) return null
    return {
      steamId,
      fetchedAt: new Date(fetchedAt),
      games: games.filter(isRecord).map(reviveGame),
    }
  }

  async saveSnapshot(snapshot: LibrarySnapshot): Promise<void> {
    await this.#storage.set(
      KEYS.snapshot,
      JSON.stringify({
        steamId: snapshot.steamId,
        fetchedAt: snapshot.fetchedAt.toISOString(),
        games: snapshot.games.map((g) => ({ ...g, lastPlayedAt: g.lastPlayedAt?.toISOString() ?? null })),
      }),
    )
  }

  async getMarks(): Promise<MarkMap> {
    const parsed = safeJson(await this.#storage.get(KEYS.marks))
    const marks = new Map<number, Mark>()
    if (!isRecord(parsed)) return marks
    for (const [appId, mark] of Object.entries(parsed)) {
      const id = Number(appId)
      if (Number.isInteger(id) && isMark(mark)) marks.set(id, mark)
    }
    return marks
  }

  async saveMarks(marks: MarkMap): Promise<void> {
    await this.#storage.set(KEYS.marks, JSON.stringify(Object.fromEntries(marks)))
  }

  async getImages(): Promise<Map<number, GameImageUrls>> {
    const parsed = safeJson(await this.#storage.get(KEYS.images))
    const images = new Map<number, GameImageUrls>()
    if (!isRecord(parsed)) return images
    for (const [appId, value] of Object.entries(parsed)) {
      const id = Number(appId)
      if (!Number.isInteger(id) || !isRecord(value)) continue
      const { header, capsule } = value
      if (typeof header !== 'string') continue
      images.set(id, { header, capsule: typeof capsule === 'string' ? capsule : null })
    }
    return images
  }

  async saveImages(images: ReadonlyMap<number, GameImageUrls>): Promise<void> {
    await this.#storage.set(KEYS.images, JSON.stringify(Object.fromEntries(images)))
  }

  async clear(): Promise<void> {
    await Promise.all(Object.values(KEYS).map((key) => this.#storage.delete(key)))
  }
}

function reviveGame(raw: Record<string, unknown>): OwnedGame {
  const { appId, name, playtimeMinutes, playtimeTwoWeeksMinutes, lastPlayedAt, iconHash } = raw
  return {
    appId: typeof appId === 'number' ? appId : 0,
    name: typeof name === 'string' ? name : '',
    playtimeMinutes: typeof playtimeMinutes === 'number' ? playtimeMinutes : 0,
    playtimeTwoWeeksMinutes: typeof playtimeTwoWeeksMinutes === 'number' ? playtimeTwoWeeksMinutes : 0,
    lastPlayedAt: typeof lastPlayedAt === 'string' ? new Date(lastPlayedAt) : null,
    iconHash: typeof iconHash === 'string' ? iconHash : null,
  }
}

function safeJson(raw: string | null): unknown {
  if (raw === null) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
