import type { AchievementSummary } from '@backlog-exorcist/core'

/** One color per counted set, in the schema's order (base game first); literal class names for Tailwind. */
const SET_COLORS = ['bg-primary', 'bg-info', 'bg-warning', 'bg-secondary', 'bg-error'] as const

export interface SetSegment {
  /** The set's ID; -1 for a game without sets, which is one segment. */
  id: number
  total: number
  unlocked: number
  color: string
}

/** The counted sets as bar segments; a game without sets is one segment. All green at 100%. */
export function setSegments(a: AchievementSummary): SetSegment[] {
  const counted = a.sets.filter((s) => s.achievable && !s.archived)
  const parts = counted.length > 0 ? counted : [{ id: -1, total: a.total, unlocked: a.unlocked ?? 0 }]
  return parts.map((s, i) => ({
    id: s.id,
    total: s.total,
    unlocked: s.unlocked,
    color: a.perfect ? 'bg-success' : (SET_COLORS[i % SET_COLORS.length] ?? 'bg-primary'),
  }))
}

/** Width of a segment's fill, in percent. */
export const fillPercent = (s: Pick<SetSegment, 'total' | 'unlocked'>) => (s.total === 0 ? 0 : Math.floor((s.unlocked / s.total) * 100))

export const sharePercent = (p: number | null) => (p === null ? '' : `${p < 10 ? p.toFixed(1) : Math.round(p)}%`)
