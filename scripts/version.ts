// The app version lives in apps/desktop/package.json (tauri.conf.json reads it from there, ADR 0021).
// Cargo.toml and Cargo.lock carry it too; this script keeps them in step.
//
//   pnpm version:set 0.2.0     set it everywhere, and date its CHANGELOG.md section ("unreleased" → today)
//   pnpm version:check v0.2.0  fail unless the tag and every file agree (used by the release workflow)
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const CRATE = 'backlog-exorcist'

export function readPackageVersion(json: string): string {
  const version: unknown = (JSON.parse(json) as Record<string, unknown>)['version']
  if (typeof version !== 'string') throw new Error('package.json has no version.')
  return version
}

export function setPackageVersion(json: string, version: string): string {
  return replaceOnce(json, /^( {2}"version": )"[^"]*"/m, `$1"${version}"`, 'package.json version')
}

/** The `version` line of the `[package]` table, not of a dependency. */
export function readCargoTomlVersion(toml: string): string {
  return matchOnce(toml, /^\[package\][^[]*?^version = "([^"]*)"/m, 'Cargo.toml [package] version')
}

export function setCargoTomlVersion(toml: string, version: string): string {
  return replaceOnce(toml, /^(\[package\][^[]*?^version = )"[^"]*"/m, `$1"${version}"`, 'Cargo.toml [package] version')
}

export function readCargoLockVersion(lock: string): string {
  return matchOnce(lock, new RegExp(`^name = "${CRATE}"\\r?\\nversion = "([^"]*)"`, 'm'), 'Cargo.lock entry')
}

export function setCargoLockVersion(lock: string, version: string): string {
  return replaceOnce(lock, new RegExp(`^(name = "${CRATE}"\\r?\\nversion = )"[^"]*"`, 'm'), `$1"${version}"`, 'Cargo.lock entry')
}

/**
 * Dates the version's CHANGELOG.md section: "## 0.2.0 - unreleased" becomes "## 0.2.0 - 2026-12-14".
 * Returns the text unchanged when there's no undated section for it.
 */
export function dateChangelog(changelog: string, version: string, date: string): string {
  const heading = `## ${version} - unreleased`
  return changelog
    .split('\n')
    .map((line) => (line.trimEnd() === heading ? `## ${version} - ${date}` : line))
    .join('\n')
}

/** `v1.2.3` → `1.2.3`; throws on anything that isn't a version tag. */
export function versionFromTag(tag: string): string {
  const version = tag.replace(/^refs\/tags\//, '').replace(/^v/, '')
  if (!SEMVER.test(version)) throw new Error(`Not a version tag: ${tag}`)
  return version
}

function matchOnce(text: string, pattern: RegExp, what: string): string {
  const found = pattern.exec(text)?.[1]
  if (found === undefined) throw new Error(`Could not find the ${what}.`)
  return found
}

function replaceOnce(text: string, pattern: RegExp, replacement: string, what: string): string {
  if (!pattern.test(text)) throw new Error(`Could not find the ${what}.`)
  return text.replace(pattern, replacement)
}

const files = {
  package: fileURLToPath(new URL('../apps/desktop/package.json', import.meta.url)),
  cargoToml: fileURLToPath(new URL('../apps/desktop/src-tauri/Cargo.toml', import.meta.url)),
  cargoLock: fileURLToPath(new URL('../apps/desktop/src-tauri/Cargo.lock', import.meta.url)),
  changelog: fileURLToPath(new URL('../CHANGELOG.md', import.meta.url)),
}

function versions(): Record<string, string> {
  return {
    'apps/desktop/package.json': readPackageVersion(readFileSync(files.package, 'utf8')),
    'src-tauri/Cargo.toml': readCargoTomlVersion(readFileSync(files.cargoToml, 'utf8')),
    'src-tauri/Cargo.lock': readCargoLockVersion(readFileSync(files.cargoLock, 'utf8')),
  }
}

function set(version: string): void {
  if (!SEMVER.test(version)) throw new Error(`Not a version: ${version}`)
  const edit = (path: string, change: (text: string, version: string) => string) => {
    writeFileSync(path, change(readFileSync(path, 'utf8'), version))
  }
  edit(files.package, setPackageVersion)
  edit(files.cargoToml, setCargoTomlVersion)
  edit(files.cargoLock, setCargoLockVersion)
  console.log(`Version set to ${version}.`)

  const changelog = readFileSync(files.changelog, 'utf8')
  const today = new Date().toISOString().slice(0, 10)
  const dated = dateChangelog(changelog, version, today)
  if (dated !== changelog) {
    writeFileSync(files.changelog, dated)
    console.log(`CHANGELOG.md: ${version} dated ${today}.`)
  } else if (!changelog.split('\n').some((line) => line.startsWith(`## ${version} - `))) {
    console.warn(`CHANGELOG.md has no section for ${version} yet: the release workflow needs one.`)
  }
}

function check(tag: string | undefined): void {
  const found = versions()
  const expected = tag === undefined ? found['apps/desktop/package.json'] : versionFromTag(tag)
  const wrong = Object.entries(found).filter(([, version]) => version !== expected)
  if (wrong.length > 0) {
    for (const [file, version] of wrong) console.error(`${file} has ${version}, expected ${String(expected)}.`)
    process.exit(1)
  }
  console.log(`Version ${String(expected)} everywhere.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, argument] = process.argv.slice(2)
  try {
    if (command === 'set' && argument !== undefined) set(argument)
    else if (command === 'check') check(argument)
    else {
      console.error('Usage: version.ts set <x.y.z> | check [vX.Y.Z]')
      process.exit(2)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
