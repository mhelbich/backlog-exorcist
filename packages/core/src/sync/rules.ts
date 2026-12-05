import { MARKS, type Mark } from '../domain/mark.ts'
import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'

/**
 * What syncing does with the games that carry a mark. Editable by the user; the defaults are a
 * preset. Whatever the rules say, syncing stays additive: it never removes a game from a
 * collection, and it never touches unmarked games.
 */
export const VISIBILITY_RULES = ['unchanged', 'hide', 'unhide'] as const
export type VisibilityRule = (typeof VISIBILITY_RULES)[number]

export interface MarkRule {
  readonly visibility: VisibilityRule
  /** Static user collection to add the games to; null for none. */
  readonly collection: string | null
}

export type SyncRules = Readonly<Record<Mark, MarkRule>>

export const DEFAULT_SYNC_RULES: SyncRules = {
  keep: { visibility: 'unchanged', collection: null },
  junk: { visibility: 'hide', collection: null },
  'play-next': { visibility: 'unhide', collection: 'Play next' },
  completed: { visibility: 'unchanged', collection: 'Completed' },
}

/** Same limits the Rust side enforces for collection names. */
export const MAX_COLLECTION_NAME = 100

export class InvalidSyncRuleError extends Error {
  override readonly name = 'InvalidSyncRuleError'
}

/** Trims the name; empty means "no collection". Throws for names Steam (or the bridge) won't take. */
export function normalizeCollectionName(name: string | null): string | null {
  const trimmed = name?.trim() ?? ''
  if (trimmed === '') return null
  // Code points, like Rust's chars().count() on the other side.
  if (Array.from(trimmed).length > MAX_COLLECTION_NAME) {
    throw new InvalidSyncRuleError(`Collection names can have at most ${MAX_COLLECTION_NAME} characters.`)
  }
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) {
    throw new InvalidSyncRuleError('Collection names cannot contain line breaks or other control characters.')
  }
  return trimmed
}

function isVisibilityRule(value: unknown): value is VisibilityRule {
  return typeof value === 'string' && (VISIBILITY_RULES as readonly string[]).includes(value)
}

/** Validates rules from the UI: every mark, a known visibility, a usable collection name. */
export function normalizeSyncRules(rules: SyncRules): SyncRules {
  const out = {} as Record<Mark, MarkRule>
  for (const mark of MARKS) {
    const rule = rules[mark]
    if (!isVisibilityRule(rule.visibility)) throw new InvalidSyncRuleError(`Unknown visibility rule for ${mark}.`)
    out[mark] = { visibility: rule.visibility, collection: normalizeCollectionName(rule.collection) }
  }
  return out
}

/** Reads stored rules leniently: anything missing or broken falls back to the default for that mark. */
export function parseSyncRules(raw: unknown): SyncRules {
  const out = { ...DEFAULT_SYNC_RULES } as Record<Mark, MarkRule>
  if (!isRecord(raw)) return out
  for (const mark of MARKS) {
    const rule = raw[mark]
    if (!isRecord(rule) || !isVisibilityRule(rule['visibility'])) continue
    const collection = rule['collection']
    try {
      out[mark] = {
        visibility: rule['visibility'],
        collection: typeof collection === 'string' ? normalizeCollectionName(collection) : null,
      }
    } catch {
      // Keep the default for this mark.
    }
  }
  return out
}

const KEY = 'sync.rules.v1'

export async function loadSyncRules(storage: KeyValueStorage): Promise<SyncRules> {
  return parseSyncRules(safeJson(await storage.get(KEY)))
}

export async function saveSyncRules(storage: KeyValueStorage, rules: SyncRules): Promise<SyncRules> {
  const normalized = normalizeSyncRules(rules)
  await storage.set(KEY, JSON.stringify(normalized))
  return normalized
}

export async function resetSyncRules(storage: KeyValueStorage): Promise<SyncRules> {
  await storage.delete(KEY)
  return DEFAULT_SYNC_RULES
}
