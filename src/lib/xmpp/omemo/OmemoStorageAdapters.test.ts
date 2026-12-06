import { describe, expect, it } from "vitest"
import { createNodeFileOmemoStore, SerializedOmemoStore } from "./OmemoStorageAdapters"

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
})
