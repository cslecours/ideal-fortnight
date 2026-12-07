import type { OmemoDeviceInfo } from "./omemoElements.js"

export type OmemoTrustState = "undecided" | "trusted" | "verified" | "untrusted"

export interface OmemoKeyPair {
  publicKey: Uint8Array
  privateKey: Uint8Array
}

export interface OmemoSignedPreKeyRecord {
  id: number
  keyPair: OmemoKeyPair
  signature: Uint8Array
  timestamp: number
}

export interface OmemoPreKeyRecord {
  id: number
  keyPair: OmemoKeyPair
}

export interface OmemoSessionRecord {
  remoteBareJid: string
  remoteDeviceId: number
  /** Opaque serialized session / ratchet state managed by the configured `OmemoCryptoEngine`. */
  state: Uint8Array
  updatedAt: number
}

/**
 * Pluggable persistence interface for OMEMO identity keys, prekeys, device lists, trust state,
 * and session ratchets (implement with IndexedDB in browsers, SQLite/files in Node, etc.).
 */
export interface OmemoStore {
  getLocalDeviceId(): Promise<number | undefined>
  setLocalDeviceId(deviceId: number): Promise<void>

  getIdentityKeyPair(): Promise<OmemoKeyPair | undefined>
  setIdentityKeyPair(keyPair: OmemoKeyPair): Promise<void>

  getSignedPreKey(id: number): Promise<OmemoSignedPreKeyRecord | undefined>
  getLatestSignedPreKey(): Promise<OmemoSignedPreKeyRecord | undefined>
  saveSignedPreKey(record: OmemoSignedPreKeyRecord): Promise<void>

  getPreKey(id: number): Promise<OmemoPreKeyRecord | undefined>
  savePreKey(record: OmemoPreKeyRecord): Promise<void>
  removePreKey(id: number): Promise<void>
  listPreKeys(): Promise<OmemoPreKeyRecord[]>

  getDeviceList(bareJid: string): Promise<OmemoDeviceInfo[]>
  saveDeviceList(bareJid: string, devices: OmemoDeviceInfo[]): Promise<void>

  getDeviceTrust(bareJid: string, deviceId: number): Promise<OmemoTrustState>
  setDeviceTrust(bareJid: string, deviceId: number, trust: OmemoTrustState): Promise<void>

  getSession(bareJid: string, deviceId: number): Promise<OmemoSessionRecord | undefined>
  saveSession(record: OmemoSessionRecord): Promise<void>
  removeSession(bareJid: string, deviceId: number): Promise<void>
}

/**
 * In-memory `OmemoStore` implementation suitable for tests and ephemeral browser/Node sessions.
 */
export class InMemoryOmemoStore implements OmemoStore {
  private deviceId?: number
  private identityKeyPair?: OmemoKeyPair
  private signedPreKeys = new Map<number, OmemoSignedPreKeyRecord>()
  private preKeys = new Map<number, OmemoPreKeyRecord>()
  private deviceLists = new Map<string, OmemoDeviceInfo[]>()
  private trustStates = new Map<string, OmemoTrustState>()
  private sessions = new Map<string, OmemoSessionRecord>()

  private deviceKey(bareJid: string, deviceId: number): string {
    return `${bareJid}::${deviceId}`
  }

  async getLocalDeviceId(): Promise<number | undefined> {
    return this.deviceId
  }

  async setLocalDeviceId(deviceId: number): Promise<void> {
    this.deviceId = deviceId
  }

  async getIdentityKeyPair(): Promise<OmemoKeyPair | undefined> {
    return this.identityKeyPair
  }

  async setIdentityKeyPair(keyPair: OmemoKeyPair): Promise<void> {
    this.identityKeyPair = keyPair
  }

  async getSignedPreKey(id: number): Promise<OmemoSignedPreKeyRecord | undefined> {
    return this.signedPreKeys.get(id)
  }

  async getLatestSignedPreKey(): Promise<OmemoSignedPreKeyRecord | undefined> {
    let latest: OmemoSignedPreKeyRecord | undefined
    for (const record of this.signedPreKeys.values()) {
      if (!latest || record.timestamp >= latest.timestamp) {
        latest = record
      }
    }
    return latest
  }

  async saveSignedPreKey(record: OmemoSignedPreKeyRecord): Promise<void> {
    this.signedPreKeys.set(record.id, record)
  }

  async getPreKey(id: number): Promise<OmemoPreKeyRecord | undefined> {
    return this.preKeys.get(id)
  }

  async savePreKey(record: OmemoPreKeyRecord): Promise<void> {
    this.preKeys.set(record.id, record)
  }

  async removePreKey(id: number): Promise<void> {
    this.preKeys.delete(id)
  }

  async listPreKeys(): Promise<OmemoPreKeyRecord[]> {
    return Array.from(this.preKeys.values())
  }

  async getDeviceList(bareJid: string): Promise<OmemoDeviceInfo[]> {
    return [...(this.deviceLists.get(bareJid) ?? [])]
  }

  async saveDeviceList(bareJid: string, devices: OmemoDeviceInfo[]): Promise<void> {
    this.deviceLists.set(bareJid, [...devices])
  }

  async getDeviceTrust(bareJid: string, deviceId: number): Promise<OmemoTrustState> {
    return this.trustStates.get(this.deviceKey(bareJid, deviceId)) ?? "undecided"
  }

  async setDeviceTrust(bareJid: string, deviceId: number, trust: OmemoTrustState): Promise<void> {
    this.trustStates.set(this.deviceKey(bareJid, deviceId), trust)
  }

  async getSession(bareJid: string, deviceId: number): Promise<OmemoSessionRecord | undefined> {
    return this.sessions.get(this.deviceKey(bareJid, deviceId))
  }

  async saveSession(record: OmemoSessionRecord): Promise<void> {
    this.sessions.set(this.deviceKey(record.remoteBareJid, record.remoteDeviceId), record)
  }

  async removeSession(bareJid: string, deviceId: number): Promise<void> {
    this.sessions.delete(this.deviceKey(bareJid, deviceId))
  }
}
