/**
 * A local triage verdict (ADR 0017): is this game worth my time at all? Marks live only in this
 * app; nothing is written to Steam. No mark means undecided.
 * - keep: worth owning and worth playing, leave it visible
 * - junk: not worth trying; a candidate for hiding
 *
 * Where a game is in your playing (playing, completed, ...) is a status: an opt-in group of Steam
 * collections (see sync/status.ts). Earlier versions also had the marks play-next and completed;
 * stored ones are dropped when read.
 */
export const MARKS = ['keep', 'junk'] as const

export type Mark = (typeof MARKS)[number]

export function isMark(value: unknown): value is Mark {
  return typeof value === 'string' && (MARKS as readonly string[]).includes(value)
}

/** appId → mark. Unmarked games are absent. */
export type MarkMap = ReadonlyMap<number, Mark>
