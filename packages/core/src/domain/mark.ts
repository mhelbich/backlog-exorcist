/**
 * A local triage decision. Marks live only in this app; nothing is written to Steam.
 * - keep: worth owning, leave it visible
 * - junk: candidate for hiding later
 * - play-next: shortlist for "what should I play"
 */
export const MARKS = ['keep', 'junk', 'play-next'] as const

export type Mark = (typeof MARKS)[number]

export function isMark(value: unknown): value is Mark {
  return typeof value === 'string' && (MARKS as readonly string[]).includes(value)
}

/** appId → mark. Unmarked games are absent. */
export type MarkMap = ReadonlyMap<number, Mark>
