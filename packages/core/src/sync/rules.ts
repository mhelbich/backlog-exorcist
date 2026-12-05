import { MARKS, type Mark } from '../domain/mark.ts'
import { isRecord } from '../util/json.ts'

/**
 * Shared by automations: what to do with a game's hidden status. The per-mark rules below are the
 * format before automations (sync.rules.v1); they're read only to carry a user's settings over.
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

export const LEGACY_RULES_KEY = 'sync.rules.v1'
