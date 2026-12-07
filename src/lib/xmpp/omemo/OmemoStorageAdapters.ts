import { b64ToBytes, bytesToB64 } from "../../crypto/b64.js"
import type {
  OmemoKeyPair,
  OmemoPreKeyRecord,
  OmemoSessionRecord,
  OmemoSignedPreKeyRecord,
  OmemoStore,
  OmemoTrustState,
} from "./OmemoStore.js"
import type { OmemoDeviceInfo } from "./omemoElements.js"

interface SerializedKeyPair {
  publicKey: string
  privateKey: string
}

interface SerializedSignedPreKey {
  id: number
  keyPair: SerializedKeyPair
  signature: string
  timestamp: number
}

interface SerializedPreKey {
  id: number
  keyPair: SerializedKeyPair
}

interface SerializedSession {
  remoteBareJid: string
  remoteDeviceId: number
  state: string
  updatedAt: number
}

interface SerializedOmemoState {
  version: 1
  deviceId?: number
  identityKeyPair?: SerializedKeyPair
  signedPreKeys: Record<string, SerializedSignedPreKey>
  preKeys: Record<string, SerializedPreKey>
  deviceLists: Record<string, OmemoDeviceInfo[]>
  trustStates: Record<string, OmemoTrustState>
  sessions: Record<string, SerializedSession>
}

export interface OmemoSerializationBackend {
  load(): Promise<string | null>
  save(json: string): Promise<void>
}

function emptyState(): SerializedOmemoState {
  return {
    version: 1,
    signedPreKeys: {},
    preKeys: {},
    deviceLists: {},
    trustStates: {},
    sessions: {},
  }
}

function encodeKeyPair(kp: OmemoKeyPair): SerializedKeyPair {
  return {
    publicKey: bytesToB64(kp.publicKey),
    privateKey: bytesToB64(kp.privateKey),
  }
}

function decodeKeyPair(kp: SerializedKeyPair): OmemoKeyPair {
  return {
    publicKey: b64ToBytes(kp.publicKey),
    privateKey: b64ToBytes(kp.privateKey),
  }
}

/**
 * JSON-serialized `OmemoStore` backed by any async string storage adapter
 * (e.g., Node filesystem, `localStorage`, encrypted vault, or SQLite blob).
 */
export class SerializedOmemoStore implements OmemoStore {
  private state?: SerializedOmemoState
  private loadPromise?: Promise<SerializedOmemoState>
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly backend: OmemoSerializationBackend) {}

  private deviceKey(bareJid: string, deviceId: number): string {
    return `${bareJid}::${deviceId}`
  }

  private async ensureLoaded(): Promise<SerializedOmemoState> {
    if (this.state) {
      return this.state
    }
    if (!this.loadPromise) {
      this.loadPromise = this.backend
        .load()
        .then((raw) => {
          if (!raw) {
            this.state = emptyState()
            return this.state
          }
          const parsed = JSON.parse(raw) as Partial<SerializedOmemoState>
          this.state = {
            version: 1,
            deviceId: parsed.deviceId,
            identityKeyPair: parsed.identityKeyPair,
            signedPreKeys: parsed.signedPreKeys ?? {},
            preKeys: parsed.preKeys ?? {},
            deviceLists: parsed.deviceLists ?? {},
            trustStates: parsed.trustStates ?? {},
            sessions: parsed.sessions ?? {},
          }
          return this.state
        })
        .catch((error) => {
          this.loadPromise = undefined
          throw error
        })
    }
    return this.loadPromise
  }

  private async persist(): Promise<void> {
    const state = await this.ensureLoaded()
    const snapshot = JSON.stringify(state)
    const write = this.writeQueue.then(() => this.backend.save(snapshot))
    this.writeQueue = write.catch(() => {})
    await write
  }

  async getLocalDeviceId(): Promise<number | undefined> {
    return (await this.ensureLoaded()).deviceId
  }

  async setLocalDeviceId(deviceId: number): Promise<void> {
    const state = await this.ensureLoaded()
    state.deviceId = deviceId
    await this.persist()
  }

  async getIdentityKeyPair(): Promise<OmemoKeyPair | undefined> {
    const kp = (await this.ensureLoaded()).identityKeyPair
    return kp ? decodeKeyPair(kp) : undefined
  }

  async setIdentityKeyPair(keyPair: OmemoKeyPair): Promise<void> {
    const state = await this.ensureLoaded()
    state.identityKeyPair = encodeKeyPair(keyPair)
    await this.persist()
  }

  async getSignedPreKey(id: number): Promise<OmemoSignedPreKeyRecord | undefined> {
    const rec = (await this.ensureLoaded()).signedPreKeys[String(id)]
    if (!rec) return undefined
    return {
      id: rec.id,
      keyPair: decodeKeyPair(rec.keyPair),
      signature: b64ToBytes(rec.signature),
      timestamp: rec.timestamp,
    }
  }

  async getLatestSignedPreKey(): Promise<OmemoSignedPreKeyRecord | undefined> {
    const records = Object.values((await this.ensureLoaded()).signedPreKeys)
    let latest: SerializedSignedPreKey | undefined
    for (const rec of records) {
      if (!latest || rec.timestamp >= latest.timestamp) {
        latest = rec
      }
    }
    if (!latest) return undefined
    return {
      id: latest.id,
      keyPair: decodeKeyPair(latest.keyPair),
      signature: b64ToBytes(latest.signature),
      timestamp: latest.timestamp,
    }
  }

  async saveSignedPreKey(record: OmemoSignedPreKeyRecord): Promise<void> {
    const state = await this.ensureLoaded()
    state.signedPreKeys[String(record.id)] = {
      id: record.id,
      keyPair: encodeKeyPair(record.keyPair),
      signature: bytesToB64(record.signature),
      timestamp: record.timestamp,
    }
    await this.persist()
  }

  async getPreKey(id: number): Promise<OmemoPreKeyRecord | undefined> {
    const rec = (await this.ensureLoaded()).preKeys[String(id)]
    return rec ? { id: rec.id, keyPair: decodeKeyPair(rec.keyPair) } : undefined
  }

  async savePreKey(record: OmemoPreKeyRecord): Promise<void> {
    const state = await this.ensureLoaded()
    state.preKeys[String(record.id)] = {
      id: record.id,
      keyPair: encodeKeyPair(record.keyPair),
    }
    await this.persist()
  }

  async removePreKey(id: number): Promise<void> {
    const state = await this.ensureLoaded()
    delete state.preKeys[String(id)]
    await this.persist()
  }

  async listPreKeys(): Promise<OmemoPreKeyRecord[]> {
    const state = await this.ensureLoaded()
    return Object.values(state.preKeys).map((rec) => ({
      id: rec.id,
      keyPair: decodeKeyPair(rec.keyPair),
    }))
  }

  async getDeviceList(bareJid: string): Promise<OmemoDeviceInfo[]> {
    const state = await this.ensureLoaded()
    return [...(state.deviceLists[bareJid] ?? [])]
  }

  async saveDeviceList(bareJid: string, devices: OmemoDeviceInfo[]): Promise<void> {
    const state = await this.ensureLoaded()
    state.deviceLists[bareJid] = [...devices]
    await this.persist()
  }

  async getDeviceTrust(bareJid: string, deviceId: number): Promise<OmemoTrustState> {
    const state = await this.ensureLoaded()
    return state.trustStates[this.deviceKey(bareJid, deviceId)] ?? "undecided"
  }

  async setDeviceTrust(bareJid: string, deviceId: number, trust: OmemoTrustState): Promise<void> {
    const state = await this.ensureLoaded()
    state.trustStates[this.deviceKey(bareJid, deviceId)] = trust
    await this.persist()
  }

  async getSession(bareJid: string, deviceId: number): Promise<OmemoSessionRecord | undefined> {
    const rec = (await this.ensureLoaded()).sessions[this.deviceKey(bareJid, deviceId)]
    if (!rec) return undefined
    return {
      remoteBareJid: rec.remoteBareJid,
      remoteDeviceId: rec.remoteDeviceId,
      state: b64ToBytes(rec.state),
      updatedAt: rec.updatedAt,
    }
  }

  async saveSession(record: OmemoSessionRecord): Promise<void> {
    const state = await this.ensureLoaded()
    state.sessions[this.deviceKey(record.remoteBareJid, record.remoteDeviceId)] = {
      remoteBareJid: record.remoteBareJid,
      remoteDeviceId: record.remoteDeviceId,
      state: bytesToB64(record.state),
      updatedAt: record.updatedAt,
    }
    await this.persist()
  }

  async removeSession(bareJid: string, deviceId: number): Promise<void> {
    const state = await this.ensureLoaded()
    delete state.sessions[this.deviceKey(bareJid, deviceId)]
    await this.persist()
  }
}

/**
 * Create a Node.js JSON-file backed `OmemoStore`. Lazily imports `node:fs/promises` and `node:path`
 * so browser bundles remain free of Node built-ins.
 */
export function createNodeFileOmemoStore(filePath: string): SerializedOmemoStore {
  return new SerializedOmemoStore({
    async load(): Promise<string | null> {
      const fsMod = "node:fs/promises"
      const fs = (await import(/* @vite-ignore */ fsMod)) as {
        readFile(path: string, encoding: "utf8"): Promise<string>
      }
      try {
        return await fs.readFile(filePath, "utf8")
      } catch (error) {
        if ((error as { code?: string }).code === "ENOENT") {
          return null
        }
        throw error
      }
    },
    async save(json: string): Promise<void> {
      const fsMod = "node:fs/promises"
      const pathMod = "node:path"
      const fs = (await import(/* @vite-ignore */ fsMod)) as {
        mkdir(path: string, opts: { recursive: boolean }): Promise<string | undefined>
        writeFile(path: string, data: string, opts: { encoding: "utf8"; mode: number }): Promise<void>
      }
      const nodePath = (await import(/* @vite-ignore */ pathMod)) as { dirname(p: string): string }
      await fs.mkdir(nodePath.dirname(filePath), { recursive: true })
      await fs.writeFile(filePath, json, { encoding: "utf8", mode: 0o600 })
    },
  })
}

export interface IndexedDbOmemoStoreOptions {
  /** IndexedDB database name (default: "ideal-fortnight-omemo"). */
  dbName?: string
  /** Object store name inside the database (default: "omemo"). */
  storeName?: string
  /** Record key storing the serialized OMEMO state (default: "state"). */
  recordKey?: string
  /** Optional `IDBFactory` override (defaults to `globalThis.indexedDB`). */
  indexedDB?: IDBFactory
}

/**
 * Browser `IndexedDB`-backed `OmemoStore` built on `SerializedOmemoStore`.
 */
export class IndexedDbOmemoStore extends SerializedOmemoStore {
  private readonly dbState: { promise?: Promise<IDBDatabase> }
  private readonly dbName: string
  private readonly storeName: string
  private readonly recordKey: string
  private readonly idbFactory?: IDBFactory

  constructor(options: IndexedDbOmemoStoreOptions = {}) {
    const dbName = options.dbName ?? "ideal-fortnight-omemo"
    const storeName = options.storeName ?? "omemo"
    const recordKey = options.recordKey ?? "state"
    const idbFactory = options.indexedDB ?? (typeof globalThis.indexedDB !== "undefined" ? globalThis.indexedDB : undefined)

    const dbState: { promise?: Promise<IDBDatabase> } = {}
    const openDb = (): Promise<IDBDatabase> => {
      if (dbState.promise) return dbState.promise
      if (!idbFactory) {
        return Promise.reject(new Error("IndexedDB is not available in this environment"))
      }
      const opening = new Promise<IDBDatabase>((resolve, reject) => {
        const request = idbFactory.open(dbName, 1)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName)
          }
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => {
          if (dbState.promise === opening) {
            dbState.promise = undefined
          }
          reject(request.error ?? new Error("Failed to open IndexedDB"))
        }
      })
      dbState.promise = opening
      return opening
    }

    super({
      async load(): Promise<string | null> {
        const db = await openDb()
        return await new Promise<string | null>((resolve, reject) => {
          const tx = db.transaction(storeName, "readonly")
          const req = tx.objectStore(storeName).get(recordKey)
          req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null)
          req.onerror = () => reject(req.error ?? new Error("Failed to read OMEMO state from IndexedDB"))
        })
      },
      async save(json: string): Promise<void> {
        const db = await openDb()
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, "readwrite")
          tx.objectStore(storeName).put(json, recordKey)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error ?? new Error("Failed to write OMEMO state to IndexedDB"))
        })
      },
    })

    this.dbName = dbName
    this.storeName = storeName
    this.recordKey = recordKey
    this.idbFactory = idbFactory
    this.dbState = dbState
  }

  /** Close the underlying IndexedDB connection if open. */
  async close(): Promise<void> {
    const pending = this.dbState.promise
    this.dbState.promise = undefined
    if (pending) {
      const db = await pending
      db.close()
    }
  }

  /** Return configured IndexedDB metadata. */
  getConfig(): { dbName: string; storeName: string; recordKey: string; available: boolean } {
    return {
      dbName: this.dbName,
      storeName: this.storeName,
      recordKey: this.recordKey,
      available: this.idbFactory !== undefined,
    }
  }
}
