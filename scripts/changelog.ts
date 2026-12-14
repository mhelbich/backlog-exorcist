// CHANGELOG.md, parsed: the About page shows it (nuxt.config.ts passes it to the app) and the
// release workflow takes a version's section as the GitHub release text.
//
//   node scripts/changelog.ts notes 0.2.0   print that version's section; fail without one
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export interface ChangelogGroup {
  /** "Added", "Changed", "Fixed"; empty for items before the first group heading. */
  readonly title: string
  /** Each item's text, with inline Markdown (`code`, **bold**, [links](url)) left as it is. */
  readonly items: readonly string[]
}

export interface ChangelogEntry {
  readonly version: string
  /** YYYY-MM-DD; null while unreleased. */
  readonly date: string | null
  readonly groups: readonly ChangelogGroup[]
  /** The section as written, without its heading: the release text. */
  readonly markdown: string
}

const VERSION_HEADING = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s+-\s+(.+))?\s*$/
const GROUP_HEADING = /^### (.+?)\s*$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** Versions newest first, as written. Text before the first version heading is ignored. */
export function parseChangelog(text: string): ChangelogEntry[] {
  const entries: { version: string; date: string | null; lines: string[] }[] = []
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const heading = VERSION_HEADING.exec(line)
    if (heading?.[1]) entries.push({ version: heading[1], date: heading[2] && DATE.test(heading[2].trim()) ? heading[2].trim() : null, lines: [] })
    else entries.at(-1)?.lines.push(line)
  }
  return entries.map(({ version, date, lines }) => {
    const groups: { title: string; items: string[] }[] = []
    for (const line of lines) {
      const group = GROUP_HEADING.exec(line)
      if (group?.[1]) groups.push({ title: group[1], items: [] })
      else if (/^[-*] /.test(line)) {
        if (groups.length === 0) groups.push({ title: '', items: [] })
        groups.at(-1)?.items.push(line.slice(2).trim())
      } else if (/^\s+\S/.test(line) && groups.at(-1)?.items.length) {
        // A wrapped item continues on an indented line.
        const items = groups.at(-1)?.items ?? []
        items[items.length - 1] = `${items.at(-1) ?? ''} ${line.trim()}`
      }
    }
    return { version, date, groups: groups.filter((g) => g.items.length > 0), markdown: lines.join('\n').trim() }
  })
}

/** A version's section; `v` in front is ignored, so a tag works too. */
export function changelogFor(entries: readonly ChangelogEntry[], version: string): ChangelogEntry | null {
  const wanted = version.replace(/^refs\/tags\//, '').replace(/^v/, '')
  return entries.find((e) => e.version === wanted) ?? null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, version] = process.argv.slice(2)
  if (command !== 'notes' || version === undefined) {
    console.error('Usage: changelog.ts notes <version>')
    process.exit(2)
  }
  const entry = changelogFor(parseChangelog(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')), version)
  if (!entry || entry.markdown === '') {
    console.error(`CHANGELOG.md has no section for ${version}. Add "## ${version.replace(/^v/, '')} - YYYY-MM-DD" with the release notes.`)
    process.exit(1)
  }
  console.log(entry.markdown)
}
