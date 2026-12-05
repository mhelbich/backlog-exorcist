import type { KeyValueStorage } from '@backlog-exorcist/core'
import { defaultInvoke, type Invoke } from './invoke.ts'

/** JSON files in the app data folder, written atomically by the Rust side (ADR 0011). */
export function createTauriStorage(invoke: Invoke = defaultInvoke): KeyValueStorage {
  return {
    get: (key) => invoke<string | null>('kv_get', { key }),
    set: (key, value) => invoke<null>('kv_set', { key, value }).then(() => undefined),
    delete: (key) => invoke<null>('kv_delete', { key }).then(() => undefined),
  }
}
