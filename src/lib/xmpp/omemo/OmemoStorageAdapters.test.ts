import { describe, expect, it } from "vitest"
import { createNodeFileOmemoStore, IndexedDbOmemoStore, SerializedOmemoStore } from "./OmemoStorageAdapters"

function createMockIndexedDB(options?: { failFirstOpen?: boolean }) {
  const stores = new Map<string, Map<string, unknown>>()
  let openCount = 0
  let closeCount = 0
  let shouldFailOpen = options?.failFirstOpen ?? false

  const idbFactory = {
    open(_name: string, _version?: number) {
      openCount++
      const req: Record<string, unknown> = {}
      const db = {
        objectStoreNames: {
          contains: (storeName: string) => stores.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          stores.set(storeName, new Map())
        },
        transaction: (storeName: string) => {
          const map = stores.get(storeName) ?? new Map()
          stores.set(storeName, map)
          const tx: Record<string, unknown> = {
            objectStore: () => ({
              get: (key: string) => {
                const getReq: Record<string, unknown> = {}
                queueMicrotask(() => {
                  getReq.result = map.get(key)
                  ;(getReq.onsuccess as (() => void) | undefined)?.()
                })
                return getReq
              },
              put: (val: unknown, key: string) => {
                map.set(key, val)
                queueMicrotask(() => {
                  ;(tx.oncomplete as (() => void) | undefined)?.()
                })
              },
            }),
          }
          return tx
        },
        close: () => {
          closeCount++
        },
      }
      queueMicrotask(() => {
        if (shouldFailOpen) {
          shouldFailOpen = false
          req.error = new Error("transient IDB open failure")
          ;(req.onerror as (() => void) | undefined)?.()
          return
        }
        req.result = db
        ;(req.onupgradeneeded as (() => void) | undefined)?.()
        ;(req.onsuccess as (() => void) | undefined)?.()
      })
      return req
    },
  } as unknown as IDBFactory

  return {
    idbFactory,
    get openCount() {
      return openCount
    },
    get closeCount() {
      return closeCount
    },
  }
}

describe("OMEMO Storage Adapters", () => {
  it("round-trips identity keys, prekeys, signed prekeys, device lists, trust, and sessions via SerializedOmemoStore", async () => {
    let persisted: string | null = null
    const backend = {
      async load() {
        return persisted
      },
      async save(json: string) {
        persisted = json
      },
    }

    const store1 = new SerializedOmemoStore(backend)
    await store1.setLocalDeviceId(4242)
    await store1.setIdentityKeyPair({ publicKey: new Uint8Array([1, 2, 3]), privateKey: new Uint8Array([4, 5, 6]) })
    await store1.saveSignedPreKey({
      id: 7,
      keyPair: { publicKey: new Uint8Array([10, 11]), privateKey: new Uint8Array([12, 13]) },
      signature: new Uint8Array([99, 100]),
      timestamp: 1000,
    })
    await store1.savePreKey({
      id: 1,
      keyPair: { publicKey: new Uint8Array([21]), privateKey: new Uint8Array([22]) },
    })
    await store1.saveDeviceList("bob@example.com", [{ id: 88, label: "Phone" }])
    await store1.setDeviceTrust("bob@example.com", 88, "verified")
    await store1.saveSession({
      remoteBareJid: "bob@example.com",
      remoteDeviceId: 88,
      state: new Uint8Array([7, 8, 9]),
      updatedAt: 2000,
    })

    // Reload into a fresh store instance from serialized JSON
    const store2 = new SerializedOmemoStore(backend)
    expect(await store2.getLocalDeviceId()).toBe(4242)
    expect(await store2.getIdentityKeyPair()).toEqual({
      publicKey: new Uint8Array([1, 2, 3]),
      privateKey: new Uint8Array([4, 5, 6]),
    })
    expect((await store2.getLatestSignedPreKey())?.signature).toEqual(new Uint8Array([99, 100]))
    expect(await store2.listPreKeys()).toHaveLength(1)
    expect(await store2.getDeviceList("bob@example.com")).toEqual([{ id: 88, label: "Phone" }])
    expect(await store2.getDeviceTrust("bob@example.com", 88)).toBe("verified")
    expect((await store2.getSession("bob@example.com", 88))?.state).toEqual(new Uint8Array([7, 8, 9]))

    await store2.removePreKey(1)
    await store2.removeSession("bob@example.com", 88)
    expect(await store2.listPreKeys()).toHaveLength(0)
    expect(await store2.getSession("bob@example.com", 88)).toBeUndefined()
  })

  it("persists and reloads state on disk with createNodeFileOmemoStore", async () => {
    const fsMod = "node:fs/promises"
    const osMod = "node:os"
    const pathMod = "node:path"
    const fs = (await import(/* @vite-ignore */ fsMod)) as {
      mkdtemp(prefix: string): Promise<string>
      rm(p: string, opts: { recursive: boolean; force: boolean }): Promise<void>
    }
    const os = (await import(/* @vite-ignore */ osMod)) as { tmpdir(): string }
    const path = (await import(/* @vite-ignore */ pathMod)) as { join(...parts: string[]): string }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ideal-fortnight-omemo-"))
    const filePath = path.join(tmpDir, "nested", "omemo-store.json")
    try {
      const store1 = createNodeFileOmemoStore(filePath)
      expect(await store1.getLocalDeviceId()).toBeUndefined()
      await store1.setLocalDeviceId(9001)
      await store1.setDeviceTrust("carol@example.com", 12, "trusted")

      const store2 = createNodeFileOmemoStore(filePath)
      expect(await store2.getLocalDeviceId()).toBe(9001)
      expect(await store2.getDeviceTrust("carol@example.com", 12)).toBe("trusted")
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it("serializes concurrent saves and recovers from transient load failures in SerializedOmemoStore", async () => {
    let failNextLoad = true
    const savedSnapshots: string[] = []
    let releaseFirstSave!: () => void
    const firstSaveGate = new Promise<void>((resolve) => {
      releaseFirstSave = resolve
    })

    const store = new SerializedOmemoStore({
      async load() {
        if (failNextLoad) {
          failNextLoad = false
          throw new Error("transient read error")
        }
        return null
      },
      async save(json: string) {
        if (savedSnapshots.length === 0) {
          await firstSaveGate
        }
        savedSnapshots.push(json)
      },
    })

    await expect(store.getLocalDeviceId()).rejects.toThrow("transient read error")
    expect(await store.getLocalDeviceId()).toBeUndefined()

    const p1 = store.setLocalDeviceId(111)
    const p2 = store.setDeviceTrust("bob@example.com", 222, "verified")
    releaseFirstSave()
    await Promise.all([p1, p2])

    expect(savedSnapshots).toHaveLength(2)
    const finalState = JSON.parse(savedSnapshots[1]) as { deviceId?: number; trustStates?: Record<string, string> }
    expect(finalState.deviceId).toBe(111)
    expect(finalState.trustStates?.["bob@example.com::222"]).toBe("verified")
  })

  it("persists state, closes the database via close(), and recovers from transient open failure in IndexedDbOmemoStore", async () => {
    const mock = createMockIndexedDB({ failFirstOpen: true })
    const store1 = new IndexedDbOmemoStore({ indexedDB: mock.idbFactory, dbName: "test-omemo" })
    expect(store1.getConfig()).toEqual({ dbName: "test-omemo", storeName: "omemo", recordKey: "state", available: true })

    // First open fails transiently; retry must succeed instead of staying poisoned
    await expect(store1.getLocalDeviceId()).rejects.toThrow("transient IDB open failure")
    await store1.setLocalDeviceId(777)
    expect(mock.openCount).toBe(2)

    await store1.close()
    expect(mock.closeCount).toBe(1)

    // Re-opening after close works and reloads persisted data
    const store2 = new IndexedDbOmemoStore({ indexedDB: mock.idbFactory, dbName: "test-omemo" })
    expect(await store2.getLocalDeviceId()).toBe(777)
    await store2.close()
    expect(mock.closeCount).toBe(2)
  })
})
