import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement, XmlNode } from "../../xml/xmlElement"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { EME_NAMESPACES, emeElement } from "../extensions/eme"
import { storeHint } from "../extensions/hints"
import { originIdElement } from "../extensions/stanzaIds"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import { parseCarbonMessage } from "../plugins/Carbon"
import type { PubSubPlugin } from "../pubsub/PubSubPlugin"
import type { XMPPPluginAPI } from "../XMPP.api"
import { decryptOmemoPayload, encryptOmemoPayload, type OmemoCryptoEngine, WebCryptoOmemoEngine } from "./OmemoCrypto"
import { InMemoryOmemoStore, type OmemoStore, type OmemoTrustState } from "./OmemoStore"
import {
  buildBundleElement,
  buildDeviceListElement,
  buildEncryptedElement,
  buildSceEnvelope,
  type OmemoBundle,
  type OmemoDeviceInfo,
  type OmemoEncryptedKey,
  parseBundleElement,
  parseDeviceListElement,
  parseEncryptedElement,
  parseSceEnvelope,
  type SceEnvelope,
} from "./omemoElements"

// XEP-0384: OMEMO Encryption (urn:xmpp:omemo:2) — https://xmpp.org/extensions/xep-0384.html

export type OmemoTrustPolicy = "trust-on-first-use" | "trusted-only"

export interface OmemoPluginOptions {
  /** Persistence store for keys, sessions, device lists, and trust state (defaults to InMemoryOmemoStore). */
  store?: OmemoStore
  /** Cryptographic session backend (defaults to WebCryptoOmemoEngine). */
  engine?: OmemoCryptoEngine
  /** Optional DiscoPlugin to automatically advertise `urn:xmpp:omemo:2:devices+notify`. */
  disco?: DiscoPlugin
  /** Optional human-readable label for this device in the PEP device list. */
  deviceLabel?: string
  /** Number of one-time prekeys generated on first setup (default: 25). */
  preKeyCount?: number
  /** Device trust policy when encrypting (default: "trust-on-first-use"). */
  trustPolicy?: OmemoTrustPolicy
  /** Default fallback body text sent for clients without OMEMO support. */
  fallbackBody?: string
}

export interface DecryptedOmemoMessage {
  senderBareJid: string
  senderDeviceId: number
  isCarbon: boolean
  carbonDirection?: "sent" | "received"
  envelope: SceEnvelope
  body?: string
  rawMessage: Element
}

export interface SendEncryptedMessageOptions {
  type?: "chat" | "groupchat"
  id?: string
  /** Additional recipient bare JIDs (e.g. MUC members). */
  additionalRecipientJids?: string[]
  /** Fallback body for clients that do not support OMEMO (pass `false` to omit). */
  fallbackBody?: string | false
  /** Extra XML elements to include inside the encrypted XEP-0420 `<content>` block. */
  extraContentElements?: XmlElement[]
}

const DEFAULT_PREKEY_COUNT = 25
const DEFAULT_FALLBACK_BODY = "I sent you an OMEMO encrypted message but your client doesn't seem to support that."

const PEP_OPEN_PUBLISH_OPTIONS = {
  "pubsub#access_model": "open",
  "pubsub#persist_items": "true",
  "pubsub#max_items": "1",
}

function generateDeviceId(): number {
  const bytes = new Uint32Array(1)
  crypto.getRandomValues(bytes)
  // Valid positive 31-bit integer (1 .. 2^31 - 1)
  return bytes[0] & 0x7fffffff || 1
}

function randomPadding(): string {
  const len = 16 + (crypto.getRandomValues(new Uint8Array(1))[0] % 32)
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  const rand = crypto.getRandomValues(new Uint8Array(len))
  let out = ""
  for (let i = 0; i < len; i++) {
    out += chars[rand[i] % chars.length]
  }
  return out
}

export class OmemoPlugin {
  public readonly store: OmemoStore
  public readonly engine: OmemoCryptoEngine

  private readonly disco?: DiscoPlugin
  private readonly deviceLabel?: string
  private readonly preKeyCount: number
  private readonly trustPolicy: OmemoTrustPolicy
  private readonly fallbackBody: string
  private localDeviceId?: number
  private bundleCache = new Map<string, OmemoBundle>()
  private messageListeners = new Set<(message: DecryptedOmemoMessage) => void>()
  private deviceListListeners = new Set<(bareJid: string, devices: OmemoDeviceInfo[]) => void>()
  private cleanups: Array<() => void> = []

  constructor(
    private xmpp: XMPPPluginAPI,
    private pubsub: PubSubPlugin,
    options: OmemoPluginOptions = {}
  ) {
    this.store = options.store ?? new InMemoryOmemoStore()
    this.engine = options.engine ?? new WebCryptoOmemoEngine()
    this.disco = options.disco
    this.deviceLabel = options.deviceLabel
    this.preKeyCount = options.preKeyCount ?? DEFAULT_PREKEY_COUNT
    this.trustPolicy = options.trustPolicy ?? "trust-on-first-use"
    this.fallbackBody = options.fallbackBody ?? DEFAULT_FALLBACK_BODY

    if (this.disco) {
      void this.disco.addFeature(`${Namespaces.OMEMO_DEVICES}+notify`)
    }

    // Track remote PEP device-list updates
    this.cleanups.push(
      this.pubsub.onEvent(Namespaces.OMEMO_DEVICES, (event) => {
        if (event.type !== "items" || !event.from) return
        const bareJid = getBareJidFromJid(event.from)
        const latestItem = event.items?.[0]
        if (!latestItem?.payload) return
        const devices = parseDeviceListElement(latestItem.payload)
        void this.store.saveDeviceList(bareJid, devices).then(() => {
          for (const listener of this.deviceListListeners) {
            listener(bareJid, devices)
          }
        })
      })
    )

    // Listen for inbound encrypted messages (live and XEP-0280 Carbons)
    this.cleanups.push(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (el) => {
        void this.handleInboundMessage(el)
      })
    )
  }

  get deviceId(): number | undefined {
    return this.localDeviceId
  }

  /**
   * Ensure local device ID, identity keypair, signed prekey, and one-time prekeys exist in the store,
   * publish our bundle to PEP (`urn:xmpp:omemo:2:bundles:{deviceId}`), and announce our device in
   * our own PEP device list (`urn:xmpp:omemo:2:devices`).
   */
  async initialize(): Promise<{ deviceId: number; bundle: OmemoBundle }> {
    let deviceId = await this.store.getLocalDeviceId()
    if (!deviceId) {
      deviceId = generateDeviceId()
      await this.store.setLocalDeviceId(deviceId)
    }
    this.localDeviceId = deviceId

    let identityKeyPair = await this.store.getIdentityKeyPair()
    let signedPreKey = await this.store.getLatestSignedPreKey()
    let preKeys = await this.store.listPreKeys()

    if (!identityKeyPair || !signedPreKey || preKeys.length === 0) {
      const material = await this.engine.generateDeviceMaterial(this.preKeyCount)
      identityKeyPair = material.identityKeyPair
      signedPreKey = material.signedPreKey
      preKeys = material.preKeys

      await this.store.setIdentityKeyPair(identityKeyPair)
      await this.store.saveSignedPreKey(signedPreKey)
      for (const pk of preKeys) {
        await this.store.savePreKey(pk)
      }
    }

    const bundle: OmemoBundle = {
      signedPreKeyId: signedPreKey.id,
      signedPreKeyPublic: signedPreKey.keyPair.publicKey,
      signedPreKeySignature: signedPreKey.signature,
      identityKeyPublic: identityKeyPair.publicKey,
      preKeys: preKeys.map((pk) => ({ id: pk.id, publicKey: pk.keyPair.publicKey })),
    }

    await this.publishBundle(deviceId, bundle)

    // Merge into our existing own PEP device list
    const ownBareJid = this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined
    let existingDevices: OmemoDeviceInfo[] = []
    if (ownBareJid) {
      try {
        existingDevices = await this.fetchDeviceList(ownBareJid)
      } catch {
        existingDevices = []
      }
    }
    const merged = existingDevices.filter((d) => d.id !== deviceId)
    merged.push({ id: deviceId, ...(this.deviceLabel ? { label: this.deviceLabel } : {}) })
    await this.publishDeviceList(merged)
    if (ownBareJid) {
      await this.store.saveDeviceList(ownBareJid, merged)
    }

    return { deviceId, bundle }
  }

  async publishBundle(deviceId: number, bundle: OmemoBundle): Promise<void> {
    await this.pubsub.publish(`${Namespaces.OMEMO_BUNDLES}`, String(deviceId), buildBundleElement(bundle), PEP_OPEN_PUBLISH_OPTIONS)
  }

  async publishDeviceList(devices: OmemoDeviceInfo[]): Promise<void> {
    await this.pubsub.publish(Namespaces.OMEMO_DEVICES, "current", buildDeviceListElement(devices), PEP_OPEN_PUBLISH_OPTIONS)
  }

  async fetchDeviceList(bareJid: string): Promise<OmemoDeviceInfo[]> {
    const normalized = getBareJidFromJid(bareJid)
    const items = await this.pubsub.getItems(Namespaces.OMEMO_DEVICES, { to: normalized, maxItems: 1 })
    const payload = items[0]?.payload
    const devices = payload ? parseDeviceListElement(payload) : []
    await this.store.saveDeviceList(normalized, devices)
    return devices
  }

  async fetchBundle(bareJid: string, deviceId: number): Promise<OmemoBundle | undefined> {
    const normalized = getBareJidFromJid(bareJid)
    const cacheKey = `${normalized}::${deviceId}`
    const cached = this.bundleCache.get(cacheKey)
    if (cached) {
      return cached
    }

    const items = await this.pubsub.getItems(Namespaces.OMEMO_BUNDLES, {
      to: normalized,
      itemIds: [String(deviceId)],
    })
    const payload = items[0]?.payload
    if (!payload) {
      return undefined
    }
    const bundle = parseBundleElement(payload)
    if (bundle) {
      this.bundleCache.set(cacheKey, bundle)
    }
    return bundle
  }

  setDeviceTrust(bareJid: string, deviceId: number, trust: OmemoTrustState): Promise<void> {
    return this.store.setDeviceTrust(getBareJidFromJid(bareJid), deviceId, trust)
  }

  getDeviceTrust(bareJid: string, deviceId: number): Promise<OmemoTrustState> {
    return this.store.getDeviceTrust(getBareJidFromJid(bareJid), deviceId)
  }

  private async isDeviceAllowedForEncryption(bareJid: string, deviceId: number): Promise<boolean> {
    const trust = await this.store.getDeviceTrust(bareJid, deviceId)
    if (trust === "untrusted") {
      return false
    }
    if (this.trustPolicy === "trusted-only") {
      return trust === "trusted" || trust === "verified"
    }
    return true
  }

  /**
   * Encrypt XML content elements into an XEP-0384 `<encrypted xmlns="urn:xmpp:omemo:2">` element
   * for all allowed devices of `recipientBareJids` plus our own sibling devices (for Carbons/MAM sync).
   */
  async encryptMessage(recipientBareJids: string[], content: XmlNode, options: { to?: string } = {}): Promise<XmlElement> {
    const localDeviceId = this.localDeviceId ?? (await this.store.getLocalDeviceId())
    if (!localDeviceId) {
      throw new Error("OmemoPlugin is not initialized: call initialize() first")
    }
    const ownBareJid = this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined

    const sceXml = buildSceEnvelope({
      content,
      from: ownBareJid,
      to: options.to,
      timestamp: new Date().toISOString(),
      rpad: randomPadding(),
    })

    const { ciphertext, keyAndTag } = await encryptOmemoPayload(new TextEncoder().encode(sceXml))

    const targetJids = new Set(recipientBareJids.map((j) => getBareJidFromJid(j)))
    if (ownBareJid) {
      targetJids.add(ownBareJid)
    }

    const keysByJid = new Map<string, OmemoEncryptedKey[]>()

    for (const bareJid of targetJids) {
      let devices = await this.store.getDeviceList(bareJid)
      if (devices.length === 0) {
        devices = await this.fetchDeviceList(bareJid)
      }

      const encryptedKeys: OmemoEncryptedKey[] = []
      for (const device of devices) {
        // Never encrypt to our own local device
        if (bareJid === ownBareJid && device.id === localDeviceId) {
          continue
        }
        if (!(await this.isDeviceAllowedForEncryption(bareJid, device.id))) {
          continue
        }

        const bundle = await this.fetchBundle(bareJid, device.id)
        if (!bundle) {
          continue
        }

        const wrapped = await this.engine.encryptForDevice({
          store: this.store,
          remoteBareJid: bareJid,
          remoteDeviceId: device.id,
          remoteBundle: bundle,
          plaintextKey: keyAndTag,
        })
        encryptedKeys.push({ rid: device.id, kex: wrapped.kex, data: wrapped.data })
      }

      if (encryptedKeys.length > 0) {
        keysByJid.set(bareJid, encryptedKeys)
      }
    }

    if (keysByJid.size === 0) {
      throw new Error("No trusted OMEMO recipient devices available for encryption")
    }

    return buildEncryptedElement({
      sid: localDeviceId,
      keysByJid,
      payload: ciphertext,
    })
  }

  /**
   * Encrypt and send a chat/groupchat message with XEP-0384 `<encrypted/>`, XEP-0380 `<encryption/>`,
   * XEP-0334 `<store/>`, and XEP-0359 `<origin-id/>`. Returns the message id.
   */
  async sendEncryptedMessage(to: string, body: string, options: SendEncryptedMessageOptions = {}): Promise<string> {
    const id = options.id ?? crypto.randomUUID()
    const type = options.type ?? "chat"
    const contentChildren: Array<string | XmlElement> = [h("body", {}, body)]
    if (options.extraContentElements) {
      contentChildren.push(...options.extraContentElements)
    }

    const recipients = [to, ...(options.additionalRecipientJids ?? [])]
    const encryptedEl = await this.encryptMessage(recipients, contentChildren, { to: getBareJidFromJid(to) })

    const stanzaChildren: Array<string | XmlElement> = [
      encryptedEl,
      emeElement(EME_NAMESPACES.OMEMO_2, "OMEMO"),
      storeHint(),
      originIdElement(id),
    ]
    const fallback = options.fallbackBody === undefined ? this.fallbackBody : options.fallbackBody
    if (fallback !== false) {
      stanzaChildren.push(h("body", {}, fallback))
    }

    this.xmpp.sendMessage({ to, type, id }, stanzaChildren)
    return id
  }

  /**
   * Decrypt an incoming XEP-0384 OMEMO message stanza (or unwrapped Carbon message).
   * Returns `undefined` when the stanza is not encrypted for this local device.
   */
  async decryptMessage(message: Element, carbonDirection?: "sent" | "received"): Promise<DecryptedOmemoMessage | undefined> {
    const localDeviceId = this.localDeviceId ?? (await this.store.getLocalDeviceId())
    if (!localDeviceId || !this.xmpp.jid) {
      return undefined
    }

    const encrypted = parseEncryptedElement(message)
    if (!encrypted) {
      return undefined
    }

    const ownBareJid = getBareJidFromJid(this.xmpp.jid)
    const keysForUs = encrypted.keysByJid.get(ownBareJid)
    const myKey = keysForUs?.find((k) => k.rid === localDeviceId)
    if (!myKey) {
      return undefined
    }

    const fromAttr = message.getAttribute("from")
    const senderBareJid = fromAttr ? getBareJidFromJid(fromAttr) : ownBareJid

    const keyAndTag = await this.engine.decryptFromDevice({
      store: this.store,
      senderBareJid,
      senderDeviceId: encrypted.sid,
      kex: myKey.kex,
      encryptedKey: myKey.data,
    })

    if (!encrypted.payload) {
      // Key-transport-only OMEMO message (empty payload)
      return undefined
    }

    const plaintextBytes = await decryptOmemoPayload(encrypted.payload, keyAndTag)
    const envelopeXml = new TextDecoder().decode(plaintextBytes)
    const envelope = parseSceEnvelope(envelopeXml)

    // XEP-0420 security check: if <from jid="..."/> is present inside the encrypted envelope,
    // verify it matches the outer stanza's sender bare JID.
    if (envelope.from && getBareJidFromJid(envelope.from) !== senderBareJid) {
      throw new Error(`OMEMO SCE <from> mismatch: expected ${senderBareJid}, got ${envelope.from}`)
    }

    const bodyEl = envelope.contentElements.find((el) => el.tagName === "body")
    return {
      senderBareJid,
      senderDeviceId: encrypted.sid,
      isCarbon: carbonDirection !== undefined,
      ...(carbonDirection ? { carbonDirection } : {}),
      envelope,
      body: bodyEl?.textContent ?? undefined,
      rawMessage: message,
    }
  }

  onEncryptedMessage(callback: (message: DecryptedOmemoMessage) => void): () => void {
    this.messageListeners.add(callback)
    return () => {
      this.messageListeners.delete(callback)
    }
  }

  onDeviceListUpdate(callback: (bareJid: string, devices: OmemoDeviceInfo[]) => void): () => void {
    this.deviceListListeners.add(callback)
    return () => {
      this.deviceListListeners.delete(callback)
    }
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.messageListeners.clear()
    this.deviceListListeners.clear()
    this.bundleCache.clear()
  }

  private async handleInboundMessage(el: Element): Promise<void> {
    if (this.messageListeners.size === 0 || !this.xmpp.jid) {
      return
    }

    const ownBareJid = getBareJidFromJid(this.xmpp.jid)
    const carbon = parseCarbonMessage(el, ownBareJid)
    const targetMessage = carbon ? carbon.message : el

    // Quick check before running crypto
    const hasEncrypted = Array.from(targetMessage.childNodes).some(
      (n) => isElement(n) && n.tagName === "encrypted" && n.getAttribute("xmlns") === Namespaces.OMEMO
    )
    if (!hasEncrypted) {
      return
    }

    try {
      const decrypted = await this.decryptMessage(targetMessage, carbon?.direction)
      if (!decrypted) {
        return
      }
      for (const listener of this.messageListeners) {
        listener(decrypted)
      }
    } catch (error) {
      console.error("Failed to decrypt OMEMO message:", error)
    }
  }
}
