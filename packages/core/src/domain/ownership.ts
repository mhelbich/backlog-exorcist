import { isRecord } from '../util/json.ts'

/**
 * How a game came into the library, from the Steam client's license flags (docs/steam-integration.md,
 * "How each game was acquired"). Read per game with its details, so it's a background step after a
 * Steam read and kept per app. Store purchases, keys and gifts all look like a paid license here.
 */

/** Steam's `EAppOwnershipFlags` bits that matter here. */
export const OWNERSHIP_FLAG = {
  ownsLicense: 0x1,
  freeLicense: 0x2,
  sharedLicense: 0x20,
  freeWeekend: 0x40,
  retailLicense: 0x80,
} as const

/**
 * - paid: a paid license (store purchase, key or gift; also games bought before they went free to play)
 * - claimed: a free license for a game that isn't free to play (giveaways, claimed promotions)
 * - free-to-play: a free license for a free game
 * - family: borrowed through Family Sharing
 * - other: anything else (a free weekend, no license of the user's own)
 */
export const ACQUISITIONS = ['paid', 'claimed', 'free-to-play', 'family', 'other'] as const
export type Acquisition = (typeof ACQUISITIONS)[number]

/** What the client answers per game (the bridge's `ownership`). */
export interface ClientOwnership {
  readonly appId: number
  /** `eAppOwnershipFlags` from the game's details. */
  readonly flags: number
  /** `bIsFreeApp`: free to play. */
  readonly freeApp: boolean
}

/** A checked game; `flags` is null when the client had no details for it. */
export interface OwnershipRecord {
  readonly flags: number | null
  readonly freeApp: boolean
  readonly checkedAt: Date
}

/** Licenses change rarely (a free weekend ends, sharing stops): checked again after this long. */
export const OWNERSHIP_MAX_AGE_DAYS = 30
/** Apps per Steam client request; details load in parallel, about a second per 25. */
export const OWNERSHIP_BATCH = 50

export function acquisitionOf(record: OwnershipRecord | undefined): Acquisition | null {
  if (record?.flags == null) return null
  const f = record.flags
  if (f & OWNERSHIP_FLAG.sharedLicense) return 'family'
  if (!(f & OWNERSHIP_FLAG.ownsLicense) || f & OWNERSHIP_FLAG.freeWeekend) return 'other'
  if (f & OWNERSHIP_FLAG.freeLicense) return record.freeApp ? 'free-to-play' : 'claimed'
  return 'paid'
}

export function ownershipDue(record: OwnershipRecord | undefined, now: Date): boolean {
  return record === undefined || now.getTime() - record.checkedAt.getTime() > OWNERSHIP_MAX_AGE_DAYS * 86_400_000
}

/** Lenient: a broken entry is dropped (and checked again). */
export function reviveOwnershipRecord(raw: unknown): OwnershipRecord | null {
  if (!isRecord(raw) || typeof raw['checkedAt'] !== 'string') return null
  const checkedAt = new Date(raw['checkedAt'])
  if (Number.isNaN(checkedAt.getTime())) return null
  const flags = raw['flags']
  if (flags !== null && (typeof flags !== 'number' || !Number.isInteger(flags) || flags < 0)) return null
  return { flags, freeApp: raw['freeApp'] === true, checkedAt }
}
