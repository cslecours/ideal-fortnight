import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { Namespaces } from "../namespaces"
import type { XMPPPluginAPI } from "../XMPP.api"

// XEP-0333: Displayed Markers (Chat Markers) — https://xmpp.org/extensions/xep-0333.html
// XEP-0184: Message Delivery Receipts — https://xmpp.org/extensions/xep-0184.html

export type ChatMarkerType = "received" | "displayed" | "acknowledged"

export interface ChatMarkerEvent {
  from: string
  type: ChatMarkerType
  messageId: string
  messageType?: string
  raw: Element
}

export interface DeliveryReceiptEvent {
  from: string
  messageId: string
  messageType?: string
  raw: Element
}

export interface ChatMarkersPluginOptions {
  /** Optional DiscoPlugin to advertise urn:xmpp:chat-markers:0 and urn:xmpp:receipts. */
  disco?: DiscoPlugin
  /** Automatically reply with XEP-0184 <received/> when receiving a message containing <request/> (default: false). */
  autoSendReceipts?: boolean
  /** Invoked whenever an incoming XEP-0333 chat marker is received. */
  onMarker?: (event: ChatMarkerEvent) => void
  /** Invoked whenever an incoming XEP-0184 delivery receipt is received. */
  onReceipt?: (event: DeliveryReceiptEvent) => void
}

const MARKER_TYPES = new Set<string>(["received", "displayed", "acknowledged"])

/** Build a XEP-0333 `<markable xmlns="urn:xmpp:chat-markers:0"/>` child element for outgoing messages. */
export function markableElement(): XmlElement {
  return h("markable", { xmlns: Namespaces.CHAT_MARKERS })
}

/** Build a XEP-0333 chat marker element (`<received/>`, `<displayed/>`, or `<acknowledged/>`). */
export function chatMarkerElement(type: ChatMarkerType, messageId: string): XmlElement {
  return h(type, { xmlns: Namespaces.CHAT_MARKERS, id: messageId })
}

/** Returns true if the message contains a `<markable xmlns="urn:xmpp:chat-markers:0"/>` child. */
export function isMarkable(message: Element): boolean {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return false
  }
  return Array.from(message.childNodes).some(
    (n) => isElement(n) && n.tagName === "markable" && n.getAttribute("xmlns") === Namespaces.CHAT_MARKERS
  )
}

/** Parse an incoming XEP-0333 chat marker from a `<message>` stanza. */
export function parseChatMarker(message: Element): ChatMarkerEvent | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const from = message.getAttribute("from")
  if (!from) {
    return undefined
  }
  const markerEl = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && MARKER_TYPES.has(n.tagName) && n.getAttribute("xmlns") === Namespaces.CHAT_MARKERS
  )
  if (!markerEl) {
    return undefined
  }
  const messageId = markerEl.getAttribute("id")
  if (!messageId) {
    return undefined
  }
  const messageType = message.getAttribute("type") ?? undefined
  return {
    from,
    type: markerEl.tagName as ChatMarkerType,
    messageId,
    ...(messageType !== undefined ? { messageType } : {}),
    raw: message,
  }
}

/** Build a XEP-0184 `<request xmlns="urn:xmpp:receipts"/>` child element for outgoing messages. */
export function receiptRequestElement(): XmlElement {
  return h("request", { xmlns: Namespaces.RECEIPTS })
}

/** Build a XEP-0184 `<received xmlns="urn:xmpp:receipts" id="..."/>` delivery receipt element. */
export function receiptReceivedElement(messageId: string): XmlElement {
  return h("received", { xmlns: Namespaces.RECEIPTS, id: messageId })
}

/** Returns true if the message requests a XEP-0184 delivery receipt. */
export function hasReceiptRequest(message: Element): boolean {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return false
  }
  return Array.from(message.childNodes).some(
    (n) => isElement(n) && n.tagName === "request" && n.getAttribute("xmlns") === Namespaces.RECEIPTS
  )
}

/** Parse an incoming XEP-0184 delivery receipt (`<received xmlns="urn:xmpp:receipts" id="..."/>`). */
export function parseDeliveryReceipt(message: Element): DeliveryReceiptEvent | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const from = message.getAttribute("from")
  if (!from) {
    return undefined
  }
  const receivedEl = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "received" && n.getAttribute("xmlns") === Namespaces.RECEIPTS
  )
  if (!receivedEl) {
    return undefined
  }
  const messageId = receivedEl.getAttribute("id")
  if (!messageId) {
    return undefined
  }
  const messageType = message.getAttribute("type") ?? undefined
  return {
    from,
    messageId,
    ...(messageType !== undefined ? { messageType } : {}),
    raw: message,
  }
}

export class ChatMarkersPlugin {
  private markerListeners = new Set<(event: ChatMarkerEvent) => void>()
  private receiptListeners = new Set<(event: DeliveryReceiptEvent) => void>()
  private cleanups: Array<() => void> = []
  private readonly autoSendReceipts: boolean

  constructor(
    private xmpp: XMPPPluginAPI,
    options: ChatMarkersPluginOptions = {}
  ) {
    this.autoSendReceipts = options.autoSendReceipts ?? false
    if (options.onMarker) {
      this.markerListeners.add(options.onMarker)
    }
    if (options.onReceipt) {
      this.receiptListeners.add(options.onReceipt)
    }

    if (options.disco) {
      void options.disco.addFeature(Namespaces.CHAT_MARKERS)
      void options.disco.addFeature(Namespaces.RECEIPTS)
    }

    this.cleanups.push(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (message) => {
        const marker = parseChatMarker(message)
        if (marker) {
          for (const listener of this.markerListeners) {
            listener(marker)
          }
        }

        const receipt = parseDeliveryReceipt(message)
        if (receipt) {
          for (const listener of this.receiptListeners) {
            listener(receipt)
          }
        }

        if (this.autoSendReceipts && hasReceiptRequest(message)) {
          const from = message.getAttribute("from")
          const id = message.getAttribute("id")
          const msgType = message.getAttribute("type") ?? "chat"
          if (from && id && msgType !== "groupchat") {
            this.sendReceipt(from, id, msgType)
          }
        }
      })
    )
  }

  /**
   * Send a XEP-0333 chat marker (`received`, `displayed`, or `acknowledged`).
   * Includes a XEP-0334 `<store xmlns="urn:xmpp:hints"/>` hint for `displayed` markers.
   */
  sendMarker(to: string, type: ChatMarkerType, messageId: string, messageType = "chat"): void {
    const children: XmlElement[] = [chatMarkerElement(type, messageId)]
    if (type === "displayed") {
      children.push(h("store", { xmlns: Namespaces.HINTS }))
    }
    this.xmpp.sendMessage({ to, type: messageType }, children)
  }

  /** Send a XEP-0184 delivery receipt for `messageId`. */
  sendReceipt(to: string, messageId: string, messageType = "chat"): void {
    this.xmpp.sendMessage({ to, type: messageType }, receiptReceivedElement(messageId))
  }

  onMarker(callback: (event: ChatMarkerEvent) => void): () => void {
    this.markerListeners.add(callback)
    return () => {
      this.markerListeners.delete(callback)
    }
  }

  onReceipt(callback: (event: DeliveryReceiptEvent) => void): () => void {
    this.receiptListeners.add(callback)
    return () => {
      this.receiptListeners.delete(callback)
    }
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.markerListeners.clear()
    this.receiptListeners.clear()
  }
}
