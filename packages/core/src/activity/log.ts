import type { Mark } from '../domain/mark.ts'
import type { Clock, KeyValueStorage } from '../ports.ts'
import { systemClock } from '../ports.ts'
import type { PendingChange } from '../sync/changes.ts'
import { normalizeChange, parsePendingChanges } from '../sync/changes.ts'
import type { ChangeOrigin } from '../sync/pending.ts'
import { isRecord, safeJson } from '../util/json.ts'

/**
 * What the app did and when, for the Activity page and bug reports: changes applied to Steam with
 * where they came from, syncs, marks (summarized), rule and status edits, and errors. Kept locally
 * for 90 days, at most 2,000 entries. Never holds the API key or request URLs (ADR 0006).
 */

export interface AppliedChange {
  readonly appId: number
  readonly name: string
  readonly change: PendingChange
  readonly origin: ChangeOrigin
}

export type ActivityArea = 'library' | 'steam' | 'store' | 'achievements' | 'ownership' | 'apply' | 'interface'

export type ActivityEvent =
  /** An apply to Steam: what was written, what Steam didn't take, and collection edits. */
  | {
      readonly kind: 'apply'
      readonly changes: readonly AppliedChange[]
      readonly failed: readonly AppliedChange[]
      readonly edits: readonly string[]
      readonly failedEdits: readonly string[]
    }
  /** Owned games from the Web API (`library`) or apps, hidden status and collections from the client (`steam`). */
  | { readonly kind: 'sync'; readonly source: 'library' | 'steam'; readonly count: number; readonly ms: number }
  /** Marks set (or cleared, `mark` null) on these games; merged with the previous entry for a few minutes. */
  | { readonly kind: 'marks'; readonly mark: Mark | null; readonly games: readonly { readonly appId: number; readonly name: string }[] }
  /** Rules saved, reset or deleted; merged with the previous entry for a few minutes. */
  | { readonly kind: 'rules'; readonly count: number }
  | { readonly kind: 'status-group'; readonly names: readonly string[] | null }
  /** A backup written (by hand or automatically) or imported, with how many marks it held. */
  | { readonly kind: 'backup'; readonly action: 'export' | 'import' | 'auto'; readonly marks: number }
  | { readonly kind: 'error'; readonly area: ActivityArea; readonly message: string }

export type ActivityEntry = ActivityEvent & { readonly at: Date }

export const ACTIVITY_MAX_AGE_DAYS = 90
export const ACTIVITY_MAX_ENTRIES = 2000
/** Marks and rule edits this close to the previous entry of the same kind are merged into it. */
const MERGE_MS = 5 * 60_000

const KEY = 'activity.v1'

/** Adds an event, merging marks and rule edits into a recent entry of the same kind; then prunes. */
export function addActivity(entries: readonly ActivityEntry[], event: ActivityEvent, at: Date): ActivityEntry[] {
  const last = entries.at(-1)
  const recent = last !== undefined && at.getTime() - last.at.getTime() < MERGE_MS
  let next: ActivityEntry[]
  if (recent && event.kind === 'marks' && last.kind === 'marks' && last.mark === event.mark) {
    const seen = new Set(event.games.map((g) => g.appId))
    next = [...entries.slice(0, -1), { ...last, at, games: [...last.games.filter((g) => !seen.has(g.appId)), ...event.games] }]
  } else if (recent && event.kind === 'rules' && last.kind === 'rules') {
    next = [...entries.slice(0, -1), { ...event, at }]
  } else {
    next = [...entries, { ...event, at }]
  }
  return pruneActivity(next, at)
}

export function pruneActivity(entries: readonly ActivityEntry[], now: Date): ActivityEntry[] {
  const oldest = now.getTime() - ACTIVITY_MAX_AGE_DAYS * 86_400_000
  return entries.filter((e) => e.at.getTime() >= oldest).slice(-ACTIVITY_MAX_ENTRIES)
}

/** The last change applied to Steam for this game, for its details ("Hidden in Steam on … by a rule"). */
export function lastSteamChange(entries: readonly ActivityEntry[], appId: number): (AppliedChange & { readonly at: Date }) | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e?.kind !== 'apply') continue
    const found = e.changes.findLast((c) => c.appId === appId)
    if (found) return { ...found, at: e.at }
  }
  return null
}

// ---- storage -----------------------------------------------------------------

const AREAS: readonly ActivityArea[] = ['library', 'steam', 'store', 'achievements', 'ownership', 'apply', 'interface']

function parseOrigin(raw: unknown): ChangeOrigin {
  if (isRecord(raw) && raw['kind'] === 'status' && typeof raw['status'] === 'string') return { kind: 'status', status: raw['status'] }
  if (isRecord(raw) && raw['kind'] === 'rule' && typeof raw['ruleId'] === 'string') return { kind: 'rule', ruleId: raw['ruleId'] }
  return { kind: 'you' }
}

function parseApplied(raw: unknown): AppliedChange[] {
  if (!Array.isArray(raw)) return []
  return (raw as unknown[]).flatMap((item) => {
    if (!isRecord(item) || typeof item['appId'] !== 'number' || typeof item['name'] !== 'string') return []
    const [change] = parsePendingChanges([item['change']])
    return change ? [{ appId: item['appId'], name: item['name'], change: normalizeChange(change), origin: parseOrigin(item['origin']) }] : []
  })
}

const strings = (raw: unknown): string[] => (Array.isArray(raw) ? (raw as unknown[]).filter((s): s is string => typeof s === 'string') : [])

function parseEntry(raw: unknown): ActivityEntry | null {
  if (!isRecord(raw) || typeof raw['at'] !== 'string') return null
  const at = new Date(raw['at'])
  if (Number.isNaN(at.getTime())) return null
  switch (raw['kind']) {
    case 'apply':
      return { kind: 'apply', at, changes: parseApplied(raw['changes']), failed: parseApplied(raw['failed']), edits: strings(raw['edits']), failedEdits: strings(raw['failedEdits']) }
    case 'sync':
      if ((raw['source'] !== 'library' && raw['source'] !== 'steam') || typeof raw['count'] !== 'number' || typeof raw['ms'] !== 'number') return null
      return { kind: 'sync', at, source: raw['source'], count: raw['count'], ms: raw['ms'] }
    case 'marks': {
      const mark = raw['mark'] === 'keep' || raw['mark'] === 'junk' ? raw['mark'] : null
      const games = Array.isArray(raw['games'])
        ? (raw['games'] as unknown[]).flatMap((g) => (isRecord(g) && typeof g['appId'] === 'number' && typeof g['name'] === 'string' ? [{ appId: g['appId'], name: g['name'] }] : []))
        : []
      return { kind: 'marks', at, mark, games }
    }
    case 'rules':
      return typeof raw['count'] === 'number' ? { kind: 'rules', at, count: raw['count'] } : null
    case 'status-group':
      return { kind: 'status-group', at, names: raw['names'] === null ? null : strings(raw['names']) }
    case 'backup': {
      const action = raw['action'] === 'export' || raw['action'] === 'import' || raw['action'] === 'auto' ? raw['action'] : null
      return action && typeof raw['marks'] === 'number' ? { kind: 'backup', at, action, marks: raw['marks'] } : null
    }
    case 'error': {
      const area = AREAS.find((a) => a === raw['area'])
      return area && typeof raw['message'] === 'string' ? { kind: 'error', at, area, message: raw['message'] } : null
    }
    default:
      return null
  }
}

/** Lenient: entries that don't parse are dropped. */
export function parseActivity(raw: unknown): ActivityEntry[] {
  if (!Array.isArray(raw)) return []
  return (raw as unknown[]).flatMap((item) => {
    const entry = parseEntry(item)
    return entry ? [entry] : []
  })
}

export interface ActivityLog {
  /** Never throws: a broken write must not break what it records. */
  record(event: ActivityEvent): Promise<void>
  list(): Promise<ActivityEntry[]>
  clear(): Promise<void>
}

/** Writes one after another, so events from background work in parallel don't overwrite each other. */
export function createActivityLog({ storage, clock = systemClock }: { storage: KeyValueStorage; clock?: Clock }): ActivityLog {
  let queue = Promise.resolve()
  const read = async () => {
    const raw = await storage.get(KEY)
    return raw === null ? [] : parseActivity(safeJson(raw))
  }
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task)
    queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
  return {
    record: (event) =>
      serial(async () => {
        try {
          await storage.set(KEY, JSON.stringify(addActivity(await read(), event, clock.now())))
        } catch {
          // The activity is a record, not a dependency.
        }
      }),
    list: () => serial(read),
    clear: () => serial(() => storage.delete(KEY)),
  }
}

/** For callers without a log (tests, the CLI). */
export const noActivity: ActivityLog = { record: () => Promise.resolve(), list: () => Promise.resolve([]), clear: () => Promise.resolve() }
