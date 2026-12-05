import { isSteamId64, type SteamId64 } from './game.ts'

export type ProfileRef =
  | { readonly kind: 'steamid'; readonly steamId: SteamId64 }
  | { readonly kind: 'vanity'; readonly vanity: string }

export class InvalidProfileInputError extends Error {
  override readonly name = 'InvalidProfileInputError'
}

// Steam custom URLs: 2–32 chars of letters, digits, underscore, hyphen.
const VANITY = /^[A-Za-z0-9_-]{2,32}$/

/**
 * Accepts what a user is likely to paste:
 * - 76561198000000000
 * - https://steamcommunity.com/profiles/76561198000000000/
 * - https://steamcommunity.com/id/somename
 * - somename
 */
export function parseProfileInput(raw: string): ProfileRef {
  const input = raw.trim()
  if (input === '') throw new InvalidProfileInputError('Enter a Steam profile URL, custom URL name or SteamID64.')

  if (isSteamId64(input)) return { kind: 'steamid', steamId: input }

  const url = tryParseUrl(input)
  if (url) {
    const host = url.hostname.toLowerCase()
    if (host !== 'steamcommunity.com' && host !== 'www.steamcommunity.com') {
      throw new InvalidProfileInputError(`Not a Steam Community URL: ${url.hostname}`)
    }
    const [section, value] = url.pathname.split('/').filter(Boolean)
    if (section === 'profiles' && value !== undefined && isSteamId64(value)) return { kind: 'steamid', steamId: value }
    if (section === 'id' && value !== undefined && VANITY.test(value)) return { kind: 'vanity', vanity: value }
    throw new InvalidProfileInputError('Expected a URL like steamcommunity.com/id/<name> or /profiles/<SteamID64>.')
  }

  if (VANITY.test(input)) return { kind: 'vanity', vanity: input }
  throw new InvalidProfileInputError(`Not a valid Steam profile: ${input}`)
}

function tryParseUrl(input: string): URL | null {
  const candidate = /^https?:\/\//i.test(input) ? input : input.includes('steamcommunity.com') ? `https://${input}` : null
  if (candidate === null) return null
  try {
    return new URL(candidate)
  } catch {
    return null
  }
}
