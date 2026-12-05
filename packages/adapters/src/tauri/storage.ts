import type { KeyValueStorage } from '@backlog-exorcist/core'
import { defaultInvoke, type Invoke } from './invoke.ts'

const decoder = new TextDecoder()

/**
 * JSON files in the app data folder, written atomically by the Rust side (ADR 0011). Reads come
 * back as raw bytes, which is much faster for large values than a JSON-encoded string; an empty
 * answer means the key has no value.
 */
export function createTauriStorage(invoke: Invoke = defaultInvoke): KeyValueStorage {
  return {
    get: async (key) => {
      const bytes = await invoke<ArrayBuffer>('kv_get', { key })
      return bytes.byteLength === 0 ? null : decoder.decode(bytes)
    },
    set: (key, value) => invoke<null>('kv_set', { key, value }).then(() => undefined),
    delete: (key) => invoke<null>('kv_delete', { key }).then(() => undefined),
  }
}
