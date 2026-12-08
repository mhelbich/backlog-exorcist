import type { ClientAppLogo, ClientOwnership, SteamClientBridge, SteamClientState, SteamClientStatus } from '@backlog-exorcist/core'
import { defaultInvoke, type Invoke } from './invoke.ts'

/**
 * The running Steam client, through Rust commands that talk to its devtools (ADR 0004).
 * JS sends only data (app IDs, a collection name); the scripts that run in Steam live in Rust.
 */
export function createTauriSteamClientBridge(invoke: Invoke = defaultInvoke): SteamClientBridge {
  return {
    status: () => invoke<SteamClientStatus>('steam_client_status'),
    readState: (extraAppIds = []) => invoke<SteamClientState>('steam_client_state', { extraAppIds: [...extraAppIds] }),
    appLogo: (appId) => invoke<ClientAppLogo | null>('steam_client_app_logo', { appId }),
    ownership: (appIds) => invoke<ClientOwnership[]>('steam_client_ownership', { appIds: [...appIds] }),
    setHidden: (appIds, hidden) =>
      invoke<null>('steam_client_set_hidden', { appIds: [...appIds], hidden }).then(() => undefined),
    addToCollection: (name, appIds) =>
      invoke<null>('steam_client_add_to_collection', { name, appIds: [...appIds] }).then(() => undefined),
    removeFromCollection: (name, appIds) =>
      invoke<null>('steam_client_remove_from_collection', { name, appIds: [...appIds] }).then(() => undefined),
    createCollection: (name) => invoke<null>('steam_client_create_collection', { name }).then(() => undefined),
    renameCollection: (id, name) => invoke<null>('steam_client_rename_collection', { id, name }).then(() => undefined),
    deleteCollection: (id) => invoke<null>('steam_client_delete_collection', { id }).then(() => undefined),
    restart: (debug) => invoke<null>('steam_client_restart', { debug }).then(() => undefined),
  }
}
