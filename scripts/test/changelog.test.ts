import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { changelogFor, parseChangelog } from '../changelog.ts'

const text = `# Changelog

Intro text.

## 0.2.0 - unreleased

### Changed
- **Rules** apply on their own.
- A long item that wraps
  onto the next line.

### Fixed
- Icons.

## 0.1.0 - 2026-12-11

- First release.
`

describe('changelog', () => {
  it('reads versions, dates, groups and items, wrapped lines joined', () => {
    const [next, first] = parseChangelog(text)
    expect(next).toMatchObject({ version: '0.2.0', date: null })
    expect(next?.groups).toEqual([
      { title: 'Changed', items: ['**Rules** apply on their own.', 'A long item that wraps onto the next line.'] },
      { title: 'Fixed', items: ['Icons.'] },
    ])
    expect(first).toMatchObject({ version: '0.1.0', date: '2026-12-11', groups: [{ title: '', items: ['First release.'] }] })
    expect(first?.markdown).toBe('- First release.')
  })

  it('finds a section by version or tag', () => {
    const entries = parseChangelog(text)
    expect(changelogFor(entries, 'v0.1.0')?.version).toBe('0.1.0')
    expect(changelogFor(entries, 'refs/tags/v0.2.0')?.version).toBe('0.2.0')
    expect(changelogFor(entries, '9.9.9')).toBeNull()
  })

  it('has a section for the current app version', () => {
    const version = (JSON.parse(readFileSync(new URL('../../apps/desktop/package.json', import.meta.url), 'utf8')) as { version: string }).version
    const changelog = parseChangelog(readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'))
    expect(changelogFor(changelog, version)?.groups.length).toBeGreaterThan(0)
  })
})
