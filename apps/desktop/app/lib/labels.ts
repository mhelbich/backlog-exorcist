import type { AppKind, Mark, PendingChange, VisibilityRule } from '@backlog-exorcist/core'

export const markLabels: Record<Mark, string> = {
  keep: 'Keep',
  junk: 'Junk',
}

export const kindLabels: Record<AppKind, string> = {
  game: 'Game',
  playtest: 'Playtest',
  'test-server': 'Test server',
  tool: 'Tool / server',
  demo: 'Demo',
  soundtrack: 'Soundtrack',
  application: 'Software',
  shortcut: 'Non-Steam',
  other: 'Other',
}

export const visibilityLabels: Record<VisibilityRule, string> = {
  unchanged: "Don't change",
  hide: 'Hide',
  unhide: 'Unhide',
}

/** An applied change in the past tense: "hidden in Steam", "added to "Games"". */
export function describeDone(change: PendingChange): string {
  if (change.kind === 'hidden') return change.hidden ? 'hidden in Steam' : 'unhidden in Steam'
  return change.member ? `added to "${change.collection}"` : `removed from "${change.collection}"`
}
