import type { Websocket } from "../websocket/websocket.js"
import { createElement } from "../xml/createElement.js"
import { findChildElement, getChildText } from "../xml/parseXml.js"
import type { XmlElement, XmlNode } from "../xml/xmlElement.js"
import { DiscoPlugin, type DiscoPluginOptions } from "./disco/DiscoPlugin.js"
import { type DelayInfo, parseDelay } from "./extensions/delay.js"
import { parseOccupantId } from "./extensions/occupantId.js"
import { getTrustedStanzaId, originIdElement, parseStanzaIds } from "./extensions/stanzaIds.js"
import { getBareJidFromJid, getResourceFromJid } from "./jid.js"
import { Namespaces } from "./namespaces.js"
import { parseCarbonMessage } from "./plugins/CarbonsPlugin.js"
import { type ConnectOptions, XMPPConnection, type XMPPConnectionState } from "./XMPPConnection.js"
import type { StreamError } from "./xmpp.errors.js"

export interface XMPPPlugin {
  readonly name: string
  /** Optional XEP feature namespaces automatically registered with `client.disco`. */
  readonly features?: string[]
  install(client: XMPPClient): void
  dispose?(): void
}

export type ClientMessageSource = "live" | "carbon-sent" | "carbon-received" | "muc"

export interface ClientMessage {
  source: ClientMessageSource
  id?: string
  originId?: string
  stanzaId?: string
  from?: string
  to?: string
  type?: string
  roomJid?: string
  nick?: string
  /** XEP-0421 anonymous unique occupant ID (present on groupchat messages when supported by the MUC). */
  occupantId?: string
  body?: string
  subject?: string
  delay?: DelayInfo
  raw: Element
}

export interface SendChatMessageOptions {
  type?: "chat" | "groupchat" | "normal"
  id?: string
  /** Explicit XEP-0359 `<origin-id/>` value; defaults to the generated/provided `id`. Pass `false` to omit. */
  originId?: string | false
  children?: Array<string | XmlElement>
}

export interface XMPPClientOptions {
  /** Reuse an existing `XMPPConnection` instance instead of creating a new one. */
  connection?: XMPPConnection
  /** Custom `Websocket` transport passed to `new XMPPConnection(websocket)` when `connection` is omitted. */
  websocket?: Websocket
  /** Options forwarded to the built-in `DiscoPlugin`. */
  disco?: DiscoPluginOptions
  /** Maximum number of deduplication keys retained in memory (default: 500). */
  dedupeCacheSize?: number
  /** Plugins to install immediately during construction. */
  plugins?: XMPPPlugin[]
}

const DEFAULT_DEDUPE_CACHE_SIZE = 500

/**
 * Convenience helper to adapt a standalone plugin class or setup callback into an `XMPPPlugin`.
 */
export function createPlugin<T>(
  name: string,
  factory: (client: XMPPClient) => T,
  options?: {
    features?: string[]
    dispose?: (instance: T) => void
  }
): XMPPPlugin & { readonly instance: T | undefined } {
  let instance: T | undefined
  return {
    name,
    features: options?.features,
    get instance() {
      return instance
    },
    install(client: XMPPClient) {
      instance = factory(client)
    },
    dispose() {
      if (instance !== undefined) {
        if (options?.dispose) {
          options.dispose(instance)
        } else if (typeof (instance as { dispose?: () => void }).dispose === "function") {
          ;(instance as { dispose: () => void }).dispose()
        }
        instance = undefined
      }
    },
  }
}

/**
 * High-level XMPP client facade unifying `XMPPConnection`, `DiscoPlugin`, a managed plugin
 * registry with automatic XEP-0030/0115 feature advertisement, single-call `dispose()`, and a
 * centralized typed message pipeline with XEP-0280 Carbons, XEP-0045 MUC, and XEP-0359
 * `origin-id`/`stanza-id` deduplication.
 */
export class XMPPClient {
  public readonly connection: XMPPConnection
  public readonly disco: DiscoPlugin

  private plugins = new Map<string, XMPPPlugin>()
  private pluginInstances = new Map<string, unknown>()
  private pluginOrder: string[] = []
  private pluginFeatureCleanups = new Map<string, Array<() => void>>()
  private messageListeners = new Set<(message: ClientMessage) => void>()
  private seenMessageKeys = new Set<string>()
  private readonly dedupeCacheSize: number
  private cleanups: Array<() => void> = []
  private disposed = false

  constructor(options: XMPPClientOptions = {}) {
    this.connection = options.connection ?? new XMPPConnection(options.websocket)
    this.disco = new DiscoPlugin(this.connection, options.disco)
    this.dedupeCacheSize = Math.max(0, options.dedupeCacheSize ?? DEFAULT_DEDUPE_CACHE_SIZE)

    this.cleanups.push(
      this.connection.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (el) => {
        this.handleInboundMessage(el)
      })
    )

    if (options.plugins) {
      for (const plugin of options.plugins) {
        this.use(plugin)
      }
    }
  }

  get jid(): string | undefined {
    return this.connection.jid
  }

  get domain(): string | undefined {
    return this.connection.context.domain
  }

  /** Register and install a plugin, automatically advertising any declared `features` via `DiscoPlugin`. */
  use(plugin: XMPPPlugin): this {
    if (this.disposed) {
      throw new Error("Cannot install a plugin on a disposed XMPPClient")
    }
    if (this.plugins.has(plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is already registered`)
    }

    this.plugins.set(plugin.name, plugin)
    this.pluginOrder.push(plugin.name)

    try {
      plugin.install(this)
    } catch (error) {
      this.plugins.delete(plugin.name)
      const idx = this.pluginOrder.lastIndexOf(plugin.name)
      if (idx !== -1) {
        this.pluginOrder.splice(idx, 1)
      }
      throw error
    }

    if (plugin.features) {
      const featureCleanups: Array<() => void> = []
      for (const feature of new Set(plugin.features)) {
        featureCleanups.push(this.disco.registerFeature(feature))
      }
      this.pluginFeatureCleanups.set(plugin.name, featureCleanups)
    }

    return this
  }

  /**
   * Register a `BaseXMPPPlugin` (or any disposable plugin instance) under `name`,
   * automatically disposing it on `client.dispose()` and returning the typed instance.
   */
  register<T extends { dispose?(): void }>(name: string, plugin: T, features?: string[]): T {
    this.use({
      name,
      features,
      install: () => {},
      dispose: () => {
        plugin.dispose?.()
      },
    })
    this.pluginInstances.set(name, plugin)
    return plugin
  }

  /** Retrieve a registered plugin (or instance registered via `register()`) by name. */
  getPlugin<T = XMPPPlugin>(name: string): T | undefined {
    if (this.pluginInstances.has(name)) {
      return this.pluginInstances.get(name) as T
    }
    return this.plugins.get(name) as T | undefined
  }

  hasPlugin(name: string): boolean {
    return this.plugins.has(name)
  }

  listPlugins(): string[] {
    return [...this.pluginOrder]
  }

  /** Dispose and unregister a plugin by name, removing any Disco features exclusively owned by it. */
  removePlugin(name: string): boolean {
    const plugin = this.plugins.get(name)
    if (!plugin) {
      return false
    }

    this.plugins.delete(name)
    this.pluginInstances.delete(name)
    const idx = this.pluginOrder.indexOf(name)
    if (idx !== -1) {
      this.pluginOrder.splice(idx, 1)
    }

    plugin.dispose?.()

    const featureCleanups = this.pluginFeatureCleanups.get(name)
    if (featureCleanups) {
      for (const release of featureCleanups) {
        release()
      }
      this.pluginFeatureCleanups.delete(name)
    }

    return true
  }

  connect(options: ConnectOptions): Promise<void> {
    return this.connection.connect(options)
  }

  disconnect(): Promise<void> {
    return this.connection.disconnect()
  }

  /** Abandon the underlying transport immediately without disabling automatic reconnection. */
  abort(): void {
    this.connection.abort()
  }

  sendMessage(attrs: { to: string; type: string; id?: string }, children?: XmlNode): void {
    this.connection.sendMessage(attrs, children)
  }

  /**
   * Send a chat/groupchat message with an automatic `id` and XEP-0359 `<origin-id/>`.
   * Returns the message `id`.
   */
  sendChatMessage(to: string, body: string, options: SendChatMessageOptions = {}): string {
    const id = options.id ?? crypto.randomUUID()
    const type = options.type ?? "chat"
    const children: Array<string | XmlElement> = [createElement("body", {}, body)]

    if (options.originId !== false) {
      children.push(originIdElement(options.originId ?? id))
    }
    if (options.children) {
      children.push(...options.children)
    }

    this.connection.sendMessage({ to, type, id }, children)
    return id
  }

  sendPresence(attrs?: { to?: string; type?: string; from?: string }, children?: XmlNode): void {
    this.connection.sendPresence(attrs, children)
  }

  onConnectionStatusChange(callback: (status: XMPPConnectionState) => void): () => void {
    return this.connection.onConnectionStatusChange(callback)
  }

  onStreamError(callback: (error: StreamError) => void): () => void {
    return this.connection.onStreamError(callback)
  }

  /**
   * Subscribe to the unified message pipeline covering live messages, XEP-0280 Carbons,
   * and XEP-0045 MUC messages with XEP-0359 `origin-id`/`stanza-id` deduplication.
   */
  onMessage(callback: (message: ClientMessage) => void): () => void {
    this.messageListeners.add(callback)
    return () => {
      this.messageListeners.delete(callback)
    }
  }

  /** Clear the in-memory deduplication cache. */
  clearDedupeCache(): void {
    this.seenMessageKeys.clear()
  }

  /**
   * Tear down all registered plugins (in reverse installation order), `DiscoPlugin`,
   * message pipeline listeners, and the underlying `XMPPConnection`.
   */
  async dispose(): Promise<void> {
    if (this.disposed) {
      return
    }
    this.disposed = true

    const namesReversed = [...this.pluginOrder].reverse()
    for (const name of namesReversed) {
      const plugin = this.plugins.get(name)
      try {
        plugin?.dispose?.()
      } catch (error) {
        console.error(`Error disposing plugin "${name}":`, error)
      }
    }
    this.plugins.clear()
    this.pluginInstances.clear()
    this.pluginOrder = []
    for (const featureCleanups of this.pluginFeatureCleanups.values()) {
      for (const release of featureCleanups) {
        release()
      }
    }
    this.pluginFeatureCleanups.clear()

    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.messageListeners.clear()
    this.seenMessageKeys.clear()

    this.disco.dispose()
    await this.connection.disconnect()
    await this.connection.unsubscribe()
  }

  private handleInboundMessage(el: Element): void {
    const parsed = this.classifyMessage(el)
    if (!parsed) {
      return
    }

    const dedupeKeys = this.buildDedupeKeys(parsed)
    if (dedupeKeys.length > 0 && this.dedupeCacheSize > 0) {
      if (dedupeKeys.some((key) => this.seenMessageKeys.has(key))) {
        // Still record any additional key from the duplicate (e.g. stanza-id learned from a carbon)
        this.rememberKeys(dedupeKeys)
        return
      }
      this.rememberKeys(dedupeKeys)
    }

    for (const listener of this.messageListeners) {
      listener(parsed)
    }
  }

  private classifyMessage(el: Element): ClientMessage | undefined {
    // Skip MAM archive result wrappers, PubSub event notifications, and MucSub event wrappers; those are handled by their plugins.
    if (
      findChildElement(el, "result", Namespaces.MAM) ||
      findChildElement(el, "event", Namespaces.PUBSUB_EVENT) ||
      findChildElement(el, "event", Namespaces.MUCSUB)
    ) {
      return undefined
    }

    const ownBareJid = this.connection.jid ? getBareJidFromJid(this.connection.jid) : undefined

    // Check XEP-0280 Message Carbons (including rejecting spoofed carbon envelopes)
    const hasCarbonWrapper = Boolean(
      findChildElement(el, "sent", Namespaces.CARBONS) || findChildElement(el, "received", Namespaces.CARBONS)
    )
    if (hasCarbonWrapper) {
      if (!ownBareJid) {
        return undefined
      }
      const carbon = parseCarbonMessage(el, ownBareJid)
      if (!carbon) {
        return undefined
      }
      const inner = carbon.message
      const { originId } = parseStanzaIds(inner)
      const stanzaId = getTrustedStanzaId(inner, ownBareJid)
      const subject = getChildText(inner, "subject")
      const delay = carbon.delay ?? parseDelay(inner)
      return {
        source: carbon.direction === "sent" ? "carbon-sent" : "carbon-received",
        id: carbon.id,
        originId,
        stanzaId,
        from: carbon.from,
        to: carbon.to,
        type: carbon.type,
        body: carbon.body,
        subject,
        ...(delay ? { delay } : {}),
        raw: inner,
      }
    }

    const type = el.getAttribute("type") ?? undefined
    const from = el.getAttribute("from") ?? undefined
    const to = el.getAttribute("to") ?? undefined
    const id = el.getAttribute("id") ?? undefined
    const body = getChildText(el, "body")
    const subject = getChildText(el, "subject")
    const delay = parseDelay(el)
    const { originId } = parseStanzaIds(el)

    if (type === "groupchat") {
      const roomJid = from ? getBareJidFromJid(from) : undefined
      const nick = from ? getResourceFromJid(from) : undefined
      const stanzaId = roomJid ? getTrustedStanzaId(el, roomJid) : undefined
      const occupantId = parseOccupantId(el)
      return {
        source: "muc",
        id,
        originId,
        stanzaId,
        from,
        to,
        type,
        roomJid,
        nick,
        ...(occupantId !== undefined ? { occupantId } : {}),
        body,
        subject,
        ...(delay ? { delay } : {}),
        raw: el,
      }
    }

    const stanzaId = ownBareJid ? getTrustedStanzaId(el, ownBareJid) : undefined
    return {
      source: "live",
      id,
      originId,
      stanzaId,
      from,
      to,
      type,
      body,
      subject,
      ...(delay ? { delay } : {}),
      raw: el,
    }
  }

  private buildDedupeKeys(msg: ClientMessage): string[] {
    const keys: string[] = []
    const ownBareJid = this.connection.jid ? getBareJidFromJid(this.connection.jid) : undefined

    if (msg.stanzaId) {
      const archiveScope = msg.source === "muc" ? (msg.roomJid ?? "") : (ownBareJid ?? "")
      keys.push(`stanza:${archiveScope}:${msg.stanzaId}`)
    }

    if (msg.originId) {
      let originScope = ""
      if (msg.source === "muc") {
        originScope = msg.roomJid ?? ""
      } else if (msg.source === "carbon-sent") {
        originScope = msg.to ? getBareJidFromJid(msg.to) : ""
      } else {
        originScope = msg.from ? getBareJidFromJid(msg.from) : ""
      }
      keys.push(`origin:${originScope}:${msg.originId}`)
    }

    return keys
  }

  private rememberKeys(keys: string[]): void {
    for (const key of keys) {
      if (this.seenMessageKeys.has(key)) {
        continue
      }
      this.seenMessageKeys.add(key)
      if (this.seenMessageKeys.size > this.dedupeCacheSize) {
        const oldest = this.seenMessageKeys.values().next().value
        if (oldest !== undefined) {
          this.seenMessageKeys.delete(oldest)
        }
      }
    }
  }
}
