import type { LibraryEntry } from '../library/service.ts'
import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'
import { automationChanges, isComplete, type Automation } from './automations.ts'
import { changeKey, sameChange, shownInSnapshot, type PendingChange } from './changes.ts'

/**
 * The pending list (ADR 0023): the stored queue of what the user did directly, plus what the
 * enabled rules ask for, computed from the current library on every read and never stored.
 */

/** Where a pending change comes from, for the outbox (ADR 0024). */
export type ChangeOrigin =
  /** Queued directly: the Steam menu, the selection bar. */
  | { readonly kind: 'you' }
  /** Queued by setting a play status; `status` is the status collection's name. */
  | { readonly kind: 'status'; readonly status: string }
  /** Asked for by an enabled rule (an automation in the code). */
  | { readonly kind: 'rule'; readonly ruleId: string }

export interface PendingItem {
  readonly change: PendingChange
  readonly origin: ChangeOrigin
}

/** A rule's change the user discarded: it stays out while the game still matches the rule. */
export interface RuleException {
  readonly ruleId: string
  /** The change's `changeKey`: the game and what the rule would change about it. */
  readonly key: string
}

export interface RuleChange {
  readonly change: PendingChange
  readonly ruleId: string
}

/**
 * What the enabled rules ask for that Steam (as last read) doesn't show yet. Where two rules ask for
 * the same thing differently, the later one wins; a stored change for the same key wins over both;
 * excepted changes are left out.
 */
export function ruleChanges(
  entries: readonly LibraryEntry[],
  rules: readonly Automation[],
  stored: readonly PendingChange[],
  exceptions: readonly RuleException[],
): RuleChange[] {
  const byKey = new Map<string, RuleChange>()
  for (const rule of rules) {
    if (!rule.enabled || !isComplete(rule)) continue
    for (const change of automationChanges(entries, rule)) {
      const key = changeKey(change)
      byKey.delete(key)
      byKey.set(key, { change, ruleId: rule.id })
    }
  }
  const entryOf = new Map(entries.map((e) => [e.game.appId, e]))
  const storedKeys = new Set(stored.map(changeKey))
  return [...byKey.values()].filter(
    ({ change, ruleId }) =>
      !shownInSnapshot(change, entryOf.get(change.appId)) &&
      !storedKeys.has(changeKey(change)) &&
      !exceptions.some((x) => x.ruleId === ruleId && x.key === changeKey(change)),
  )
}

/**
 * The exceptions that still apply: the rule exists and the game still matches it. Once a game stops
 * matching (unmarked, marked otherwise), its exception ends, so matching again counts as a new decision.
 */
export function liveExceptions(exceptions: readonly RuleException[], entries: readonly LibraryEntry[], rules: readonly Automation[]): RuleException[] {
  return exceptions.filter((x) => {
    const rule = rules.find((r) => r.id === x.ruleId)
    // automationChanges only lists games that match the rule.
    return rule !== undefined && automationChanges(entries, rule).some((c) => changeKey(c) === x.key)
  })
}

/** The stored queue with origins: changes into a status collection come from setting a status. */
export function storedItems(stored: readonly PendingChange[], statusNames: readonly string[]): PendingItem[] {
  return stored.map((change) => ({
    change,
    origin: change.kind === 'collection' && statusNames.includes(change.collection) ? { kind: 'status', status: change.collection } : { kind: 'you' },
  }))
}

/** Exceptions for these rule changes (discarding them), added to the existing ones. */
export function exceptFor(exceptions: readonly RuleException[], discarded: readonly RuleChange[]): RuleException[] {
  const added = discarded
    .map(({ change, ruleId }) => ({ ruleId, key: changeKey(change) }))
    .filter((x) => !exceptions.some((e) => e.ruleId === x.ruleId && e.key === x.key))
  return [...exceptions, ...added]
}

/** The rule changes among these changes (the ones not in the stored queue). */
export function matchingRuleChanges(changes: readonly PendingChange[], ruleList: readonly RuleChange[]): RuleChange[] {
  return ruleList.filter((r) => changes.some((c) => sameChange(c, r.change)))
}

// ---- storage ---------------------------------------------------------------

const KEY = 'sync.rule-exceptions.v1'
const KEY_PATTERN = /^(hidden:\d+|collection:\d+:.+)$/

/** Lenient: entries that don't parse are dropped. */
export function parseRuleExceptions(raw: unknown): RuleException[] {
  if (!Array.isArray(raw)) return []
  return (raw as unknown[]).flatMap((item) =>
    isRecord(item) && typeof item['ruleId'] === 'string' && typeof item['key'] === 'string' && KEY_PATTERN.test(item['key'])
      ? [{ ruleId: item['ruleId'], key: item['key'] }]
      : [],
  )
}

export async function loadRuleExceptions(storage: KeyValueStorage): Promise<RuleException[]> {
  const raw = await storage.get(KEY)
  return raw === null ? [] : parseRuleExceptions(safeJson(raw))
}

export async function saveRuleExceptions(storage: KeyValueStorage, exceptions: readonly RuleException[]): Promise<void> {
  if (exceptions.length === 0) await storage.delete(KEY)
  else await storage.set(KEY, JSON.stringify(exceptions))
}
