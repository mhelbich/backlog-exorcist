import type { AppKind, Mark, VisibilityRule } from '@backlog-exorcist/core'

export const markLabels: Record<Mark, string> = {
  keep: 'Keep',
  junk: 'Junk',
  'play-next': 'Play next',
  completed: 'Completed',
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
