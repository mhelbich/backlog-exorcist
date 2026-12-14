import { describe, expect, it } from 'vitest'
import {
  dateChangelog,
  readCargoLockVersion,
  readCargoTomlVersion,
  readPackageVersion,
  setCargoLockVersion,
  setCargoTomlVersion,
  setPackageVersion,
  versionFromTag,
} from '../version.ts'

const toml = `[package]
name = "backlog-exorcist"
version = "0.1.0"
edition = "2024"

[dependencies]
tauri = { version = "2.13.0", features = [] }
`

const lock = `[[package]]
name = "backlog-ex"
version = "9.9.9"

[[package]]
name = "backlog-exorcist"
version = "0.1.0"
dependencies = [
`

describe('version', () => {
  it('reads and sets the package.json version without touching the rest', () => {
    const json = '{\n  "name": "x",\n  "version": "0.1.0",\n  "dependencies": { "y": "1.0.0" }\n}\n'
    const updated = setPackageVersion(json, '0.2.0')
    expect(readPackageVersion(updated)).toBe('0.2.0')
    expect(updated).toContain('"y": "1.0.0"')
  })

  it('changes only the [package] version in Cargo.toml', () => {
    const updated = setCargoTomlVersion(toml, '1.0.0')
    expect(readCargoTomlVersion(updated)).toBe('1.0.0')
    expect(updated).toContain('tauri = { version = "2.13.0"')
  })

  it("changes only the app's own entry in Cargo.lock", () => {
    const updated = setCargoLockVersion(lock, '1.0.0')
    expect(readCargoLockVersion(updated)).toBe('1.0.0')
    expect(updated).toContain('version = "9.9.9"')
  })

  it('works with Windows line endings', () => {
    const crlf = lock.replaceAll('\n', '\r\n')
    expect(readCargoLockVersion(setCargoLockVersion(crlf, '1.0.0'))).toBe('1.0.0')
  })

  it('dates the changelog section of the version and leaves the rest', () => {
    const text = '# Changelog\n\n## 0.2.0 - unreleased\n\n- New.\n\n## 0.1.0 - 2026-12-11\n'
    expect(dateChangelog(text, '0.2.0', '2026-12-14')).toContain('## 0.2.0 - 2026-12-14\n')
    expect(dateChangelog(text, '0.1.0', '2026-12-14')).toBe(text)
    expect(dateChangelog(text, '0.2', '2026-12-14')).toBe(text)
  })

  it('reads versions from tags and rejects other refs', () => {
    expect(versionFromTag('v0.1.0')).toBe('0.1.0')
    expect(versionFromTag('refs/tags/v1.2.3-beta.1')).toBe('1.2.3-beta.1')
    expect(() => versionFromTag('main')).toThrow('Not a version tag')
    expect(() => versionFromTag('v1.2')).toThrow('Not a version tag')
  })
})
