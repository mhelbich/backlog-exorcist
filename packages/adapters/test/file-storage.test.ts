import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFileStorage } from '../src/node/index.ts'

describe('createFileStorage', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bx-storage-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('stores, overwrites, reads and deletes values', async () => {
    const storage = createFileStorage(join(dir, 'nested'))
    await expect(storage.get('a')).resolves.toBeNull()
    await storage.set('a', '{"x":1}')
    await storage.set('a', '{"x":2}')
    await expect(storage.get('a')).resolves.toBe('{"x":2}')
    await storage.delete('a')
    await storage.delete('a')
    await expect(storage.get('a')).resolves.toBeNull()
  })

  it('leaves no temp files behind', async () => {
    const storage = createFileStorage(dir)
    await storage.set('library.snapshot.v1', '[]')
    await expect(readdir(dir)).resolves.toEqual(['library.snapshot.v1.json'])
  })

  it('rejects keys that could escape the directory', async () => {
    const storage = createFileStorage(dir)
    await expect(storage.set('../evil', 'x')).rejects.toThrow('Invalid storage key')
  })
})
