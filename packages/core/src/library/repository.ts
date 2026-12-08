import { isSteamId64, type GameImageUrls, type OwnedGame, type SteamId64 } from '../domain/game.ts'
import { isMark, type Mark, type MarkMap } from '../domain/mark.ts'
import type { Achievement, AchievementRecord, AchievementRecords, AchievementSet } from '../domain/achievements.ts'
import { reviveLogoRecord, type LogoRecord } from '../domain/logo.ts'
import type { ClientApp, ClientSnapshot, SteamClientCollection } from '../domain/steam-client.ts'
import { reviveOwnershipRecord, type OwnershipRecord } from '../domain/ownership.ts'
import {
  isCountryCode,
  type StoreCategory,
  type StoreDetails,
  type StoreNames,
  type StorePrice,
  type StoreRecord,
  type StoreRecords,
  type StoreReview,
} from '../domain/store.ts'
import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'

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
  client: 'steam.client.v1',
  /** Store data per app, with its fetch time; separate from the snapshot so a refresh doesn't rewrite it (ADR 0011). */
  storeDetails: 'store.details.v1',
  storeNames: 'store.names.v1',
  /** Achievement totals and lists per app (ADR 0015), separate like the store data. */
  achievements: 'achievements.v1',
  /** Library logos from the Steam client, per app, with their lookup time. */
  logos: 'steam.logos.v1',
  /** License flags from the Steam client, per app, with their check time. */
  ownership: 'steam.ownership.v1',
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
      const { header, capsule, hero } = value
      if (typeof header !== 'string') continue
      const urls: GameImageUrls = { header, capsule: typeof capsule === 'string' ? capsule : null }
      // No hero key: stored before hero art was fetched. The legacy hero URL serves outdated art for many games,
      // so it isn't used here; enrich() fetches the real one.
      images.set(id, typeof hero === 'string' || hero === null ? { ...urls, hero } : urls)
    }
    return images
  }

  async saveImages(images: ReadonlyMap<number, GameImageUrls>): Promise<void> {
    await this.#storage.set(KEYS.images, JSON.stringify(Object.fromEntries(images)))
  }

  async getClientSnapshot(): Promise<ClientSnapshot | null> {
    const parsed = safeJson(await this.#storage.get(KEYS.client))
    if (!isRecord(parsed)) return null
    const { readAt, hidden, collections, apps, country } = parsed
    if (typeof readAt !== 'string' || !Array.isArray(hidden) || !Array.isArray(collections) || !Array.isArray(apps)) return null
    return {
      readAt: new Date(readAt),
      hidden: hidden.filter(isId),
      collections: collections.filter(isRecord).map(reviveCollection).filter((c) => c !== null),
      apps: apps.filter(isRecord).map(reviveClientApp).filter((a) => a !== null),
      country: isCountryCode(country) ? country : null,
    }
  }

  async saveClientSnapshot(snapshot: ClientSnapshot): Promise<void> {
    await this.#storage.set(KEYS.client, JSON.stringify({ ...snapshot, readAt: snapshot.readAt.toISOString() }))
  }

  async getStoreRecords(): Promise<Map<number, StoreRecord>> {
    const parsed = safeJson(await this.#storage.get(KEYS.storeDetails))
    const records = new Map<number, StoreRecord>()
    if (!isRecord(parsed)) return records
    for (const [appId, value] of Object.entries(parsed)) {
      const id = Number(appId)
      if (!isId(id) || !isRecord(value) || typeof value['fetchedAt'] !== 'string') continue
      const fetchedAt = new Date(value['fetchedAt'])
      if (Number.isNaN(fetchedAt.getTime())) continue
      const details = value['details']
      const regionChecked = value['regionChecked'] === true ? { regionChecked: true } : {}
      if (details === null) records.set(id, { fetchedAt, details: null, ...regionChecked })
      else if (isRecord(details)) records.set(id, { fetchedAt, details: reviveStoreDetails(details), ...regionChecked })
    }
    return records
  }

  async saveStoreRecords(records: StoreRecords): Promise<void> {
    const out: Record<number, unknown> = {}
    for (const [appId, { fetchedAt, details, regionChecked }] of records) {
      out[appId] = {
        fetchedAt: fetchedAt.toISOString(),
        ...(regionChecked === true ? { regionChecked: true } : {}),
        details: details === null ? null : { ...details, releasedAt: details.releasedAt?.toISOString() ?? null },
      }
    }
    await this.#storage.set(KEYS.storeDetails, JSON.stringify(out))
  }

  async getStoreNames(): Promise<StoreNames | null> {
    const parsed = safeJson(await this.#storage.get(KEYS.storeNames))
    if (!isRecord(parsed) || typeof parsed['fetchedAt'] !== 'string') return null
    const { tags, categories } = parsed
    if (!isRecord(tags) || !isRecord(categories)) return null
    const tagNames = new Map<number, string>()
    for (const [id, name] of Object.entries(tags)) if (isId(Number(id)) && typeof name === 'string') tagNames.set(Number(id), name)
    const categoryNames = new Map<number, StoreCategory>()
    for (const [id, value] of Object.entries(categories)) {
      if (!isId(Number(id)) || !isRecord(value) || typeof value['name'] !== 'string') continue
      categoryNames.set(Number(id), { name: value['name'], type: numberOrNull(value['type']) ?? 0 })
    }
    return { fetchedAt: new Date(parsed['fetchedAt']), tags: tagNames, categories: categoryNames }
  }

  async saveStoreNames(names: StoreNames): Promise<void> {
    await this.#storage.set(
      KEYS.storeNames,
      JSON.stringify({
        fetchedAt: names.fetchedAt.toISOString(),
        tags: Object.fromEntries(names.tags),
        categories: Object.fromEntries(names.categories),
      }),
    )
  }

  async getAchievementRecords(): Promise<Map<number, AchievementRecord>> {
    const parsed = safeJson(await this.#storage.get(KEYS.achievements))
    const records = new Map<number, AchievementRecord>()
    if (!isRecord(parsed)) return records
    for (const [appId, value] of Object.entries(parsed)) {
      const id = Number(appId)
      if (!isId(id) || !isRecord(value)) continue
      const total = numberOrNull(value['total'])
      const checkedAt = dateOrNull(value['checkedAt'])
      if (total === null || checkedAt === null) continue
      const list = value['achievements']
      const achievements = Array.isArray(list) ? list.filter(isRecord).map(reviveAchievement).filter((a) => a !== null) : null
      const sets = Array.isArray(value['sets']) ? value['sets'].filter(isRecord).map(reviveAchievementSet).filter((s) => s !== null) : []
      records.set(id, {
        total,
        checkedAt,
        fetchedAt: dateOrNull(value['fetchedAt']),
        // Records from before sets (ADR 0015) have neither; they are fetched again.
        fetchedTotal: numberOrNull(value['fetchedTotal']),
        schemaHash: numberOrNull(value['schemaHash']),
        achievements,
        sets,
        private: value['private'] === true,
      })
    }
    return records
  }

  async saveAchievementRecords(records: AchievementRecords): Promise<void> {
    const out: Record<number, unknown> = {}
    for (const [appId, record] of records) {
      out[appId] = {
        ...record,
        checkedAt: record.checkedAt.toISOString(),
        fetchedAt: record.fetchedAt?.toISOString() ?? null,
        achievements: record.achievements?.map((a) => ({ ...a, unlockedAt: a.unlockedAt?.toISOString() ?? null })) ?? null,
      }
    }
    await this.#storage.set(KEYS.achievements, JSON.stringify(out))
  }

  async getLogoRecords(): Promise<Map<number, LogoRecord>> {
    const parsed = safeJson(await this.#storage.get(KEYS.logos))
    const records = new Map<number, LogoRecord>()
    if (!isRecord(parsed)) return records
    for (const [key, raw] of Object.entries(parsed)) {
      const appId = Number(key)
      const record = reviveLogoRecord(raw)
      if (isId(appId) && record !== null) records.set(appId, record)
    }
    return records
  }

  async saveLogoRecords(records: ReadonlyMap<number, LogoRecord>): Promise<void> {
    const out: Record<number, unknown> = {}
    for (const [appId, record] of records) out[appId] = { ...record, fetchedAt: record.fetchedAt.toISOString() }
    await this.#storage.set(KEYS.logos, JSON.stringify(out))
  }

  async getOwnershipRecords(): Promise<Map<number, OwnershipRecord>> {
    const parsed = safeJson(await this.#storage.get(KEYS.ownership))
    const records = new Map<number, OwnershipRecord>()
    if (!isRecord(parsed)) return records
    for (const [key, raw] of Object.entries(parsed)) {
      const appId = Number(key)
      const record = reviveOwnershipRecord(raw)
      if (isId(appId) && record !== null) records.set(appId, record)
    }
    return records
  }

  async saveOwnershipRecords(records: ReadonlyMap<number, OwnershipRecord>): Promise<void> {
    const out: Record<number, unknown> = {}
    for (const [appId, record] of records) out[appId] = { ...record, checkedAt: record.checkedAt.toISOString() }
    await this.#storage.set(KEYS.ownership, JSON.stringify(out))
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

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function dateOrNull(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function reviveAchievement(raw: Record<string, unknown>): Achievement | null {
  const { id, name, description, progress } = raw
  if (typeof id !== 'string' || id === '') return null
  const current = isRecord(progress) ? numberOrNull(progress['current']) : null
  const max = isRecord(progress) ? numberOrNull(progress['max']) : null
  return {
    id,
    key: numberOrNull(raw['key']),
    name: typeof name === 'string' ? name : id,
    description: typeof description === 'string' ? description : '',
    hidden: raw['hidden'] === true,
    setId: numberOrNull(raw['setId']) ?? 0,
    archived: raw['archived'] === true,
    unlockedAt: dateOrNull(raw['unlockedAt']),
    globalPercent: numberOrNull(raw['globalPercent']),
    progress: current !== null && max !== null ? { current, max } : null,
  }
}

function reviveAchievementSet(raw: Record<string, unknown>): AchievementSet | null {
  const id = numberOrNull(raw['id'])
  if (id === null) return null
  return {
    id,
    name: typeof raw['name'] === 'string' ? raw['name'] : '',
    dlcAppId: isId(raw['dlcAppId']) ? raw['dlcAppId'] : null,
    archived: raw['archived'] === true,
    achievable: raw['achievable'] !== false,
    completed: raw['completed'] === true,
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function reviveStoreDetails(raw: Record<string, unknown>): StoreDetails {
  const { tags, categories, review, releasedAt, description } = raw
  return {
    tags: (Array.isArray(tags) ? tags : [])
      .filter(isRecord)
      .filter((t) => isId(t['id']))
      .map((t) => ({ id: t['id'] as number, weight: numberOrNull(t['weight']) ?? 0 })),
    categories: Array.isArray(categories) ? categories.filter(isId) : [],
    review: isRecord(review) ? reviveReview(review) : null,
    developers: strings(raw['developers']),
    publishers: strings(raw['publishers']),
    releasedAt: typeof releasedAt === 'string' ? new Date(releasedAt) : null,
    free: raw['free'] === true,
    description: typeof description === 'string' ? description : null,
    // Absent: fetched before prices, so the next enrich fetches it again (isStale).
    ...('price' in raw ? { price: isRecord(raw['price']) ? revivePrice(raw['price']) : null } : {}),
    ...('unlisted' in raw ? { unlisted: raw['unlisted'] === true } : {}),
    ...(raw['regionBlocked'] === true ? { regionBlocked: true } : {}),
  }
}

function revivePrice(raw: Record<string, unknown>): StorePrice | null {
  const { country, finalCents, formatted, originalCents, formattedOriginal, discountPct } = raw
  if (!isCountryCode(country) || !isId(finalCents) || typeof formatted !== 'string') return null
  return {
    country,
    finalCents,
    formatted,
    originalCents: isId(originalCents) ? originalCents : null,
    formattedOriginal: typeof formattedOriginal === 'string' ? formattedOriginal : null,
    discountPct: numberOrNull(discountPct) ?? 0,
  }
}

function reviveReview(raw: Record<string, unknown>): StoreReview | null {
  const percent = numberOrNull(raw['percent'])
  const count = numberOrNull(raw['count'])
  if (percent === null || count === null) return null
  return { percent, count, score: numberOrNull(raw['score']) ?? 0, label: typeof raw['label'] === 'string' ? raw['label'] : '' }
}

function reviveCollection(raw: Record<string, unknown>): SteamClientCollection | null {
  const { id, name, dynamic, editable, appIds } = raw
  if (typeof id !== 'string' || typeof name !== 'string' || !Array.isArray(appIds)) return null
  return { id, name, dynamic: dynamic === true, editable: editable === true, appIds: appIds.filter(isId) }
}

function reviveClientApp(raw: Record<string, unknown>): ClientApp | null {
  const { appId, name, appType, parentAppId, inLibrary, playtimeMinutes } = raw
  if (!isId(appId) || typeof name !== 'string' || typeof appType !== 'number') return null
  return {
    appId,
    name,
    appType,
    parentAppId: isId(parentAppId) ? parentAppId : null,
    inLibrary: inLibrary === true,
    playtimeMinutes: numberOrNull(playtimeMinutes) ?? 0,
    lastPlayedAt: numberOrNull(raw['lastPlayedAt']),
    purchasedAt: numberOrNull(raw['purchasedAt']),
    reviewPercent: numberOrNull(raw['reviewPercent']),
    metacriticScore: numberOrNull(raw['metacriticScore']),
    sizeOnDisk: numberOrNull(raw['sizeOnDisk']),
    ownerAccountId: numberOrNull(raw['ownerAccountId']),
  }
}
