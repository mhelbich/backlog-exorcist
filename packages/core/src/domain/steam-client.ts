/**
 * What the running Steam client knows about the library (ADR 0004). Read through the
 * client's devtools, so it's only available while Steam runs in debug mode.
 */

export interface SteamClientCollection {
  /** `favorite`, `uncategorized`, `type-*` for system collections; `uc-<random>` for the user's own. */
  readonly id: string
  readonly name: string
  /** Dynamic collections are filter-based; apps can't be added to them by hand. */
  readonly dynamic: boolean
  /** Whether apps can be added and removed by hand. */
  readonly editable: boolean
  readonly appIds: readonly number[]
}

export interface SteamClientState {
  readonly hidden: readonly number[]
  readonly collections: readonly SteamClientCollection[]
}

export type SteamClientStatus =
  /** Connected, and every client method the bridge uses is there. */
  | { readonly kind: 'ready' }
  /** Nothing listens on the devtools port: Steam is closed or not in debug mode. */
  | { readonly kind: 'unavailable' }
  /** Connected, but a Steam update removed or renamed methods the bridge needs. */
  | { readonly kind: 'api-changed'; readonly missing: readonly string[] }

/** The user collection apps can be added to: same name, static and editable. */
export function findWritableCollection(
  collections: readonly SteamClientCollection[],
  name: string,
): SteamClientCollection | undefined {
  return collections.find((c) => c.id.startsWith('uc-') && c.name === name && !c.dynamic && c.editable)
}
