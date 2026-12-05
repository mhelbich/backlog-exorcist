import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { KeyValueStorage } from '@backlog-exorcist/core'

const SAFE_KEY = /^[A-Za-z0-9._-]+$/

/** One file per key in a directory. Writes go to a temp file first, then rename, so a crash never leaves half a file. */
export function createFileStorage(dir: string): KeyValueStorage {
  const pathFor = (key: string) => {
    if (!SAFE_KEY.test(key)) throw new Error(`Invalid storage key: ${key}`)
    return join(dir, `${key}.json`)
  }

  return {
    async get(key) {
      try {
        return await readFile(pathFor(key), 'utf8')
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },
    async set(key, value) {
      await mkdir(dir, { recursive: true })
      const target = pathFor(key)
      const temp = `${target}.${process.pid}.${Date.now()}.tmp`
      await writeFile(temp, value, 'utf8')
      await rename(temp, target)
    },
    async delete(key) {
      await rm(pathFor(key), { force: true })
    },
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
