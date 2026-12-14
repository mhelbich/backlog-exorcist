import { MARKS, type Mark } from '../domain/mark.ts'
import { APP_KINDS, type AppKind } from '../domain/steam-client.ts'
import type { LibraryEntry } from '../library/service.ts'
import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'
import type { PendingChange } from './changes.ts'
import {
  InvalidSyncRuleError,
  LEGACY_RULES_KEY,
  normalizeCollectionName,
  parseSyncRules,
  VISIBILITY_RULES,
  type SyncRules,
  type VisibilityRule,
} from './rules.ts'

/**
 * A rule that turns games into pending changes (ADR 0012). A game matches when it fits every
 * condition that is set; within a condition any listed value fits. Enabled rules apply continuously:
 * what they ask for is computed with the pending list (ADR 0023), and only additive changes: they
 * take games out of a collection only when it's named in `removeFrom` (ADR 0025). The interface calls
 * them rules.
 */
export interface Automation {
  readonly id: string
  /** Whether the rule applies. */
  readonly enabled: boolean
  /** Marks to match; empty: marked or not. */
  readonly marks: readonly Mark[]
  /** App kinds to match, as of the last read from Steam; empty: any kind. */
  readonly kinds: readonly AppKind[]
  readonly visibility: VisibilityRule
  /** Static user collection to add the games to; null for none. */
  readonly collection: string | null
  /** Static user collection to take the games out of; null for none. Never a status collection (ADR 0025). */
  readonly removeFrom: string | null
}

export const MAX_AUTOMATIONS = 50

/**
 * The presets: junk hidden, plus hiding playtests and test servers (off by default). Play status
 * isn't an automation: it's the status group (ADR 0017).
 */
export const DEFAULT_AUTOMATIONS: readonly Automation[] = [
  { id: 'junk', enabled: true, marks: ['junk'], kinds: [], visibility: 'hide', collection: null, removeFrom: null },
  { id: 'playtests', enabled: false, marks: [], kinds: ['playtest', 'test-server'], visibility: 'hide', collection: null, removeFrom: null },
]

/** A new, empty automation for the editor. It does nothing until it has a condition and an action. */
export function newAutomation(): Automation {
  return { id: `a-${Math.random().toString(36).slice(2, 10)}`, enabled: true, marks: [], kinds: [], visibility: 'unchanged', collection: null, removeFrom: null }
}

/** Has at least one condition and one action. Incomplete automations are kept but never run. */
export function isComplete(automation: Automation): boolean {
  const hasCondition = automation.marks.length > 0 || automation.kinds.length > 0
  return hasCondition && (automation.visibility !== 'unchanged' || automation.collection !== null || automation.removeFrom !== null)
}

export function matchesAutomation(entry: LibraryEntry, automation: Automation): boolean {
  if (automation.marks.length > 0 && (entry.mark === null || !automation.marks.includes(entry.mark))) return false
  if (automation.kinds.length > 0 && (entry.steam === null || !automation.kinds.includes(entry.steam.kind))) return false
  return true
}

/** The changes one automation asks for. Not diffed against Steam; the queue drops what's already there. */
export function automationChanges(entries: readonly LibraryEntry[], automation: Automation): PendingChange[] {
  if (!isComplete(automation)) return []
  const { visibility, collection, removeFrom } = automation
  return entries
    .filter((e) => matchesAutomation(e, automation))
    .flatMap(({ game: { appId } }): PendingChange[] => [
      ...(visibility === 'unchanged' ? [] : [{ kind: 'hidden', appId, hidden: visibility === 'hide' } as const]),
      ...(collection === null ? [] : [{ kind: 'collection', appId, collection, member: true } as const]),
      ...(removeFrom === null ? [] : [{ kind: 'collection', appId, collection: removeFrom, member: false } as const]),
    ])
}

/** The changes of several automations in order: where two disagree (hide and unhide), the later one wins. */
export function changesFromAutomations(entries: readonly LibraryEntry[], automations: readonly Automation[]): PendingChange[] {
  return automations.flatMap((a) => automationChanges(entries, a))
}

// ---- validation and storage ------------------------------------------------

const ID = /^[a-z0-9-]{1,40}$/

function pick<T extends string>(values: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(values)) return []
  return allowed.filter((v) => values.includes(v))
}

/** Add to and remove from one rule must name different collections. */
function collections(collection: string | null, removeFrom: string | null): Pick<Automation, 'collection' | 'removeFrom'> {
  if (collection !== null && collection === removeFrom) throw new InvalidSyncRuleError(`A rule can't add to and remove from "${collection}" at once.`)
  return { collection, removeFrom }
}

/** Checks automations from the UI; throws InvalidSyncRuleError for unusable input. */
export function normalizeAutomations(automations: readonly Automation[]): Automation[] {
  if (automations.length > MAX_AUTOMATIONS) throw new InvalidSyncRuleError(`At most ${MAX_AUTOMATIONS} automations.`)
  const ids = new Set<string>()
  return automations.map((a) => {
    if (!ID.test(a.id) || ids.has(a.id)) throw new InvalidSyncRuleError(`Bad or duplicate automation ID: ${a.id}`)
    ids.add(a.id)
    if (!(VISIBILITY_RULES as readonly string[]).includes(a.visibility)) throw new InvalidSyncRuleError('Unknown visibility action.')
    return {
      id: a.id,
      enabled: a.enabled,
      marks: pick(a.marks, MARKS),
      kinds: pick(a.kinds, APP_KINDS),
      visibility: a.visibility,
      ...collections(normalizeCollectionName(a.collection), normalizeCollectionName(a.removeFrom)),
    }
  })
}

/** Lenient: entries that don't parse are dropped, the rest is kept. */
export function parseAutomations(raw: unknown): Automation[] {
  if (!Array.isArray(raw)) return [...DEFAULT_AUTOMATIONS]
  const out: Automation[] = []
  for (const item of (raw as unknown[]).slice(0, MAX_AUTOMATIONS)) {
    if (!isRecord(item) || typeof item['id'] !== 'string' || !ID.test(item['id'])) continue
    const id = item['id']
    if (out.some((a) => a.id === id)) continue
    const visibility = item['visibility']
    if (typeof visibility !== 'string' || !(VISIBILITY_RULES as readonly string[]).includes(visibility)) continue
    const marks = pick(item['marks'], MARKS)
    const kinds = pick(item['kinds'], APP_KINDS)
    // Matched only marks that no longer exist (play next, completed; ADR 0017): it would be an empty automation.
    const hadMarks = Array.isArray(item['marks']) && item['marks'].length > 0
    if (hadMarks && marks.length === 0 && kinds.length === 0) continue
    try {
      out.push({
        id,
        enabled: item['enabled'] === true,
        marks,
        kinds,
        visibility: visibility as VisibilityRule,
        // Rules stored before ADR 0025 have no removeFrom: none.
        ...collections(
          typeof item['collection'] === 'string' ? normalizeCollectionName(item['collection']) : null,
          typeof item['removeFrom'] === 'string' ? normalizeCollectionName(item['removeFrom']) : null,
        ),
      })
    } catch {
      // A broken entry is dropped.
    }
  }
  return out
}

/** The former rules per mark (sync.rules.v1) as automations, followed by the presets they don't cover. */
export function automationsFromRules(rules: SyncRules): Automation[] {
  const fromRules = MARKS.filter((m) => rules[m].visibility !== 'unchanged' || rules[m].collection !== null).map(
    (mark): Automation => ({ id: mark, enabled: true, marks: [mark], kinds: [], removeFrom: null, ...rules[mark] }),
  )
  return [...fromRules, ...DEFAULT_AUTOMATIONS.filter((d) => d.marks.length === 0)]
}

const KEY = 'sync.automations.v1'

export async function loadAutomations(storage: KeyValueStorage): Promise<Automation[]> {
  const raw = await storage.get(KEY)
  if (raw !== null) return parseAutomations(safeJson(raw))
  const legacy = await storage.get(LEGACY_RULES_KEY)
  return legacy === null ? [...DEFAULT_AUTOMATIONS] : automationsFromRules(parseSyncRules(safeJson(legacy)))
}

export async function saveAutomations(storage: KeyValueStorage, automations: readonly Automation[]): Promise<Automation[]> {
  const normalized = normalizeAutomations(automations)
  await storage.set(KEY, JSON.stringify(normalized))
  await storage.delete(LEGACY_RULES_KEY)
  return normalized
}

export async function resetAutomations(storage: KeyValueStorage): Promise<Automation[]> {
  await storage.delete(KEY)
  await storage.delete(LEGACY_RULES_KEY)
  return [...DEFAULT_AUTOMATIONS]
}
