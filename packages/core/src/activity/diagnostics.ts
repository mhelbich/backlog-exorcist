import type { ActivityEntry } from './log.ts'

/**
 * A bug report block for "Copy for a bug report": version, platform, Steam client state, sizes and
 * the last errors. Scrubbed of anything that could identify the user or leak the key (ADR 0006),
 * even though error messages shouldn't hold either.
 */

const KEY_LIKE = /\b[0-9A-Fa-f]{32}\b/g
const STEAM_ID = /\b7656119\d{10}\b/g
/** A URL keeps its host and path; the query (where keys and IDs travel) goes. */
const URL_QUERY = /\b(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g
const WINDOWS_USER = /([A-Za-z]:\\Users\\)[^\\\s]+/g

export function scrub(text: string): string {
  return text
    .replace(URL_QUERY, '$1?…')
    .replace(KEY_LIKE, '[key-like value]')
    .replace(STEAM_ID, '[SteamID]')
    .replace(WINDOWS_USER, '$1…')
}

export interface DiagnosticsInput {
  readonly version: string
  /** The webview's user agent: OS and engine. */
  readonly platform: string
  /** The Steam client as last checked: ready, unavailable, loading, api-changed (with what's missing). */
  readonly steam: string
  readonly games: number
  readonly marked: number
  readonly pending: number
  readonly rules: number
  readonly statusGroup: boolean
  readonly activity: readonly ActivityEntry[]
  readonly now: Date
}

/** The report as Markdown, ready for a GitHub issue. */
export function diagnosticsReport(input: DiagnosticsInput): string {
  const errors = input.activity.filter((e) => e.kind === 'error').slice(-20)
  const recent = input.activity.filter((e) => e.kind !== 'error').slice(-10)
  const line = (e: ActivityEntry): string => {
    const at = e.at.toISOString().replace('T', ' ').slice(0, 19)
    switch (e.kind) {
      case 'error':
        return `- ${at} ${e.area}: ${e.message}`
      case 'apply':
        return `- ${at} apply: ${e.changes.length} written, ${e.failed.length} failed, ${e.edits.length} collection edits, ${e.failedEdits.length} failed`
      case 'sync':
        return `- ${at} sync ${e.source}: ${e.count} in ${e.ms} ms`
      case 'marks':
        return `- ${at} marks: ${e.games.length} ${e.mark ?? 'cleared'}`
      case 'rules':
        return `- ${at} rules saved: ${e.count}`
      case 'status-group':
        return `- ${at} status group: ${e.names === null ? 'removed' : e.names.length}`
      case 'backup':
        return `- ${at} backup ${e.action}: ${e.marks} marks`
    }
  }
  return scrub(
    [
      '### Diagnostics',
      '',
      `- Version: ${input.version}`,
      `- Platform: ${input.platform}`,
      `- Steam client: ${input.steam}`,
      `- Library: ${input.games} games, ${input.marked} marked, status group ${input.statusGroup ? 'on' : 'off'}, ${input.rules} rules`,
      `- Pending changes: ${input.pending}`,
      `- Created: ${input.now.toISOString()}`,
      '',
      `#### Last errors (${errors.length})`,
      ...(errors.length > 0 ? errors.map(line) : ['- none']),
      '',
      '#### Recent activity',
      ...(recent.length > 0 ? recent.map(line) : ['- none']),
    ].join('\n'),
  )
}
