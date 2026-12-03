import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { capabilitiesCache } from "../disco/caps/capabilitiesCache"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import type { XMPPPluginAPI } from "../XMPP.api"

// XEP-0085: Chat State Notifications — https://xmpp.org/extensions/xep-0085.html

export type ChatState = "active" | "composing" | "paused" | "inactive" | "gone"

export interface ChatStateEvent {
  from: string
  state: ChatState
  type?: string
  hasBody: boolean
  raw: Element
}

export interface ChatStatesPluginOptions {
  /** Optional DiscoPlugin to advertise http://jabber.org/protocol/chatstates and inspect peer caps. */
  disco?: DiscoPlugin
  /**
   * When true, suppress standalone notifications to peers whose cached disco/caps explicitly lack XEP-0085
   * (default: false). Use `sendNotificationIfSupported()` for an active disco query.
   */
  checkPeerSupport?: boolean
  /** Include `<no-store xmlns="urn:xmpp:hints"/>` on standalone chat state messages (default: true). */
  includeNoStoreHint?: boolean
  /** Invoked whenever an incoming chat state notification is received. */
  onChatState?: (event: ChatStateEvent) => void
}

const VALID_CHAT_STATES = new Set<string>(["active", "composing", "paused", "inactive", "gone"])

/**
 * Build a XEP-0085 chat state child element (e.g. `<active xmlns="http://jabber.org/protocol/chatstates"/>`)
 * for standalone notifications or attaching to outgoing chat messages.
 */
export function chatStateElement(state: ChatState): XmlElement {
  return createElement(state, { xmlns: Namespaces.CHATSTATES })
}

/**
 * Parse a direct-child XEP-0085 chat state from a `<message>` stanza.
 * Returns `undefined` for error messages or stanzas without a chat state element.
 */
export function parseChatState(message: Element): ChatState | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const el = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && VALID_CHAT_STATES.has(n.tagName) && n.getAttribute("xmlns") === Namespaces.CHATSTATES
  )
  return el ? (el.tagName as ChatState) : undefined
}

export class ChatStatesPlugin {
  private listeners = new Set<(event: ChatStateEvent) => void>()
  private observedPeers = new Set<string>()
  private cleanups: Array<() => void> = []
  private readonly disco?: DiscoPlugin
  private readonly checkPeerSupport: boolean
  private readonly includeNoStoreHint: boolean

  constructor(
    private xmpp: XMPPPluginAPI,
    options: ChatStatesPluginOptions = {}
  ) {
    this.disco = options.disco
    this.checkPeerSupport = options.checkPeerSupport ?? false
    this.includeNoStoreHint = options.includeNoStoreHint ?? true

    if (options.onChatState) {
      this.listeners.add(options.onChatState)
    }

    if (this.disco) {
      void this.disco.addFeature(Namespaces.CHATSTATES)
    }

    this.cleanups.push(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (message) => {
        const state = parseChatState(message)
        if (!state) {
          return
        }
        const from = message.getAttribute("from")
        if (!from) {
          return
        }

        // XEP-0085 §5.1: receiving a chat state from a peer implicitly confirms support
        this.observedPeers.add(from)
        this.observedPeers.add(getBareJidFromJid(from))

        const hasBody = Array.from(message.childNodes).some((n) => isElement(n) && n.tagName === "body")
        const type = message.getAttribute("type") ?? undefined
        const event: ChatStateEvent = {
          from,
          state,
          ...(type !== undefined ? { type } : {}),
          hasBody,
          raw: message,
        }
        for (const listener of this.listeners) {
          listener(event)
        }
      })
    )
  }

  private isKnownUnsupported(jid: string): boolean {
    if (this.observedPeers.has(jid) || this.observedPeers.has(getBareJidFromJid(jid))) {
      return false
    }
    if (!this.disco) {
      return false
    }
    const peerCapsInfo = this.disco.getPeerCapsInfo(jid)
    if (!peerCapsInfo) {
      return false
    }
    const cachedCaps = capabilitiesCache.get(peerCapsInfo.ver)
    if (!cachedCaps) {
      return false
    }
    return !cachedCaps.features.includes(Namespaces.CHATSTATES)
  }

  /**
   * Send a standalone XEP-0085 chat state notification.
   * Returns `false` if skipped because `checkPeerSupport` detected that the peer does not support XEP-0085.
   */
  sendNotification(jid: string, notification: ChatState, type = "chat"): boolean {
    if (this.checkPeerSupport && this.isKnownUnsupported(jid)) {
      return false
    }
    const children: XmlElement[] = [chatStateElement(notification)]
    if (this.includeNoStoreHint) {
      children.push(createElement("no-store", { xmlns: Namespaces.HINTS }))
    }
    this.xmpp.sendMessage({ to: jid, type }, children)
    return true
  }

  /**
   * Actively verify via observed chat states or `DiscoPlugin` whether `jid` supports XEP-0085,
   * and send the standalone notification only if supported.
   */
  async sendNotificationIfSupported(jid: string, notification: ChatState, type = "chat"): Promise<boolean> {
    if (this.observedPeers.has(jid) || this.observedPeers.has(getBareJidFromJid(jid))) {
      return this.sendNotification(jid, notification, type)
    }
    if (this.disco) {
      try {
        const supported = await this.disco.hasFeature(jid, Namespaces.CHATSTATES)
        if (!supported) {
          return false
        }
      } catch {
        return false
      }
    }
    return this.sendNotification(jid, notification, type)
  }

  onChatState(callback: (event: ChatStateEvent) => void): () => void {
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
    this.observedPeers.clear()
  }
}
