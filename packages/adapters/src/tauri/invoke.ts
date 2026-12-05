import { invoke as tauriInvoke } from '@tauri-apps/api/core'

/** Same shape as Tauri's `invoke`; injectable so adapters can be tested without a webview. */
export type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export const defaultInvoke: Invoke = (command, args) => tauriInvoke(command, args)
