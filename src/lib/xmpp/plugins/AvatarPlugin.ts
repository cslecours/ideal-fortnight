import { b64ToBytes, bytesToB64 } from "../../crypto/b64"
import { digest } from "../../crypto/crypto.ponyfill"
import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import type { PubSubPlugin } from "../pubsub/PubSubPlugin"

// XEP-0084: User Avatar — https://xmpp.org/extensions/xep-0084.html

export interface AvatarInfo {
  id: string
  type: string
  bytes: number
  width?: number
  height?: number
  url?: string
}

export interface AvatarData {
  id: string
  bytes: Uint8Array<ArrayBuffer>
  base64: string
  type?: string
}

export interface AvatarDimensions {
  width?: number
  height?: number
}

export interface AvatarMetadataEvent {
  jid: string
  infos: AvatarInfo[]
  /** Primary avatar metadata entry, or `null` when the user cleared/disabled their avatar. */
  primary: AvatarInfo | null
}

export interface AvatarPluginOptions {
  /** Optional DiscoPlugin to advertise urn:xmpp:avatar:metadata+notify (falls back to PubSubPlugin's disco). */
  disco?: DiscoPlugin
  /** Invoked whenever an avatar metadata PEP notification is received. */
  onAvatarMetadata?: (event: AvatarMetadataEvent) => void
}

export async function sha1Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  const hashBytes = await digest("SHA-1", copy)
  let hex = ""
  for (const byte of hashBytes) {
    hex += byte.toString(16).padStart(2, "0")
  }
  return hex
}

export function buildAvatarDataElement(base64: string): XmlElement {
  return h("data", { xmlns: Namespaces.AVATAR_DATA }, base64)
}

export function buildAvatarMetadataElement(infos: AvatarInfo[]): XmlElement {
  const children = infos.map((info) =>
    h("info", {
      id: info.id,
      type: info.type,
      bytes: String(info.bytes),
      ...(info.width !== undefined ? { width: String(info.width) } : {}),
      ...(info.height !== undefined ? { height: String(info.height) } : {}),
      ...(info.url !== undefined ? { url: info.url } : {}),
    })
  )
  return h("metadata", { xmlns: Namespaces.AVATAR_METADATA }, children.length > 0 ? children : undefined)
}

export function parseAvatarMetadata(metadataElement: Element): AvatarInfo[] {
  if (metadataElement.tagName !== "metadata") {
    return []
  }
  const xmlns = metadataElement.getAttribute("xmlns")
  if (xmlns && xmlns !== Namespaces.AVATAR_METADATA) {
    return []
  }

  const infos: AvatarInfo[] = []
  for (const child of Array.from(metadataElement.childNodes)) {
    if (!isElement(child) || child.tagName !== "info") {
      continue
    }
    const id = child.getAttribute("id")
    const type = child.getAttribute("type")
    const bytesAttr = child.getAttribute("bytes")
    if (!id || !type || !bytesAttr) {
      continue
    }
    const bytes = Number.parseInt(bytesAttr, 10)
    if (Number.isNaN(bytes)) {
      continue
    }
    const widthAttr = child.getAttribute("width")
    const heightAttr = child.getAttribute("height")
    const width = widthAttr !== null ? Number.parseInt(widthAttr, 10) : Number.NaN
    const height = heightAttr !== null ? Number.parseInt(heightAttr, 10) : Number.NaN
    const url = child.getAttribute("url") ?? undefined

    infos.push({
      id,
      type,
      bytes,
      ...(!Number.isNaN(width) ? { width } : {}),
      ...(!Number.isNaN(height) ? { height } : {}),
      ...(url !== undefined ? { url } : {}),
    })
  }
  return infos
}

export class AvatarPlugin {
  private dataCache = new Map<string, AvatarData>()
  private metadataByJid = new Map<string, AvatarInfo[]>()
  private listeners = new Set<(event: AvatarMetadataEvent) => void>()
  private cleanups: Array<() => void> = []

  constructor(
    private pubsub: PubSubPlugin,
    options: AvatarPluginOptions = {}
  ) {
    if (options.onAvatarMetadata) {
      this.listeners.add(options.onAvatarMetadata)
    }

    if (options.disco) {
      void options.disco.addFeature(`${Namespaces.AVATAR_METADATA}+notify`)
    } else {
      void this.pubsub.registerNotifyFeature(Namespaces.AVATAR_METADATA)
    }

    this.cleanups.push(
      this.pubsub.onEvent(Namespaces.AVATAR_METADATA, (event) => {
        const jid = event.from ? getBareJidFromJid(event.from) : this.pubsub.getOwnBareJid()
        if (!jid) {
          return
        }

        if (event.type === "retract" || event.type === "purge" || event.type === "delete") {
          this.metadataByJid.set(jid, [])
          this.emitMetadata({ jid, infos: [], primary: null })
          return
        }

        if (event.type === "items" && event.items && event.items.length > 0) {
          const item = event.items[0]
          const infos = item.payload ? parseAvatarMetadata(item.payload) : []
          this.metadataByJid.set(jid, infos)
          this.emitMetadata({ jid, infos, primary: infos[0] ?? null })
        }
      })
    )
  }

  private emitMetadata(event: AvatarMetadataEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  /** Return cached avatar binary data by its SHA-1 hex hash. */
  getCachedAvatar(id: string): AvatarData | undefined {
    return this.dataCache.get(id.toLowerCase())
  }

  /** Return last-known avatar metadata for a bare JID. */
  getCachedMetadata(jid: string): AvatarInfo[] | undefined {
    return this.metadataByJid.get(getBareJidFromJid(jid))
  }

  /** Fetch avatar metadata for a user (omit `jid` for own avatar metadata). */
  async getAvatarMetadata(jid?: string): Promise<AvatarInfo[]> {
    const target = jid ? getBareJidFromJid(jid) : undefined
    const items = await this.pubsub.getItems(Namespaces.AVATAR_METADATA, { to: target })
    const infos = items[0]?.payload ? parseAvatarMetadata(items[0].payload) : []
    const cacheJid = target ?? this.pubsub.getOwnBareJid()
    if (cacheJid) {
      this.metadataByJid.set(cacheJid, infos)
    }
    return infos
  }

  /**
   * Fetch avatar binary data from `urn:xmpp:avatar:data` by SHA-1 `itemId`, verifying its SHA-1 hash
   * and caching the result by hash.
   */
  async fetchAvatarData(jid: string | undefined, itemId: string, mimeType?: string): Promise<AvatarData | undefined> {
    const normalizedId = itemId.toLowerCase()
    const cached = this.dataCache.get(normalizedId)
    if (cached) {
      return cached
    }

    const target = jid ? getBareJidFromJid(jid) : undefined
    const items = await this.pubsub.getItems(Namespaces.AVATAR_DATA, {
      itemIds: [itemId],
      to: target,
    })

    const dataEl = items[0]?.payload
    if (dataEl?.tagName !== "data") {
      return undefined
    }
    const xmlns = dataEl.getAttribute("xmlns")
    if (xmlns && xmlns !== Namespaces.AVATAR_DATA) {
      return undefined
    }

    const cleanB64 = (dataEl.textContent ?? "").replace(/\s+/g, "")
    const bytes = b64ToBytes(cleanB64)
    const computedHash = await sha1Hex(bytes)
    if (computedHash !== normalizedId) {
      throw new Error(`Avatar SHA-1 hash mismatch: expected ${normalizedId}, got ${computedHash}`)
    }

    const avatarData: AvatarData = {
      id: normalizedId,
      bytes,
      base64: cleanB64,
      ...(mimeType ? { type: mimeType } : {}),
    }
    this.dataCache.set(normalizedId, avatarData)
    return avatarData
  }

  /**
   * Publish an avatar image to PEP (`urn:xmpp:avatar:data` followed by `urn:xmpp:avatar:metadata`).
   */
  async publishAvatar(bytes: Uint8Array, mimeType: string, dimensions?: AvatarDimensions): Promise<AvatarInfo> {
    const id = await sha1Hex(bytes)
    const base64 = bytesToB64(bytes)

    await this.pubsub.publish(Namespaces.AVATAR_DATA, id, buildAvatarDataElement(base64))

    const info: AvatarInfo = {
      id,
      type: mimeType,
      bytes: bytes.byteLength,
      ...(dimensions?.width !== undefined ? { width: dimensions.width } : {}),
      ...(dimensions?.height !== undefined ? { height: dimensions.height } : {}),
    }
    await this.pubsub.publish(Namespaces.AVATAR_METADATA, id, buildAvatarMetadataElement([info]))

    const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
    copy.set(bytes)
    this.dataCache.set(id, { id, bytes: copy, base64, type: mimeType })

    const ownBare = this.pubsub.getOwnBareJid()
    if (ownBare) {
      this.metadataByJid.set(ownBare, [info])
    }

    return info
  }

  /** Disable/clear the user's published avatar by publishing empty `<metadata/>` (XEP-0084 §4.2). */
  async clearAvatar(): Promise<void> {
    await this.pubsub.publish(Namespaces.AVATAR_METADATA, undefined, buildAvatarMetadataElement([]))
    const ownBare = this.pubsub.getOwnBareJid()
    if (ownBare) {
      this.metadataByJid.set(ownBare, [])
    }
  }

  onAvatarMetadata(callback: (event: AvatarMetadataEvent) => void): () => void {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.listeners.clear()
    this.dataCache.clear()
    this.metadataByJid.clear()
  }
}
