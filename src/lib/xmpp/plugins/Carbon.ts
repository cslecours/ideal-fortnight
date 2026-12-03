import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import type { DiscoPlugin } from "../disco/discoPlugin"
import type { DelayInfo } from "../extensions/delay"
import { parseForwarded } from "../extensions/forwarding"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import { type XMPPConnection, XMPPConnectionState } from "../XMPPConnection"
import { detectErrors } from "../xmpp.errors"

// XEP-0280: Message Carbons — https://xmpp.org/extensions/xep-0280.html

export interface CarbonMessage {
  direction: "sent" | "received"
  message: Element
  delay?: DelayInfo
  from?: string
  to?: string
  id?: string
  type?: string
  body?: string
}

export interface CarbonsPluginOptions {
  /** Automatically enable carbons on Connected (default: true). */
  autoEnable?: boolean
  /** Optional DiscoPlugin to verify server supports urn:xmpp:carbons:2 before enabling. */
  disco?: DiscoPlugin
  /** Invoked whenever a validated carbon copy message is received. */
  onCarbon?: (carbon: CarbonMessage) => void
}

export function enableCarbon(): XmlElement {
  return createElement("enable", { xmlns: Namespaces.CARBONS })
}

export function disableCarbon(): XmlElement {
  return createElement("disable", { xmlns: Namespaces.CARBONS })
}

/**
 * Hint child element preventing the server from carbon-copying a sensitive message (XEP-0280 §8.1).
 */
export function privateCarbonHint(): XmlElement {
  return createElement("private", { xmlns: Namespaces.CARBONS })
}

/**
 * Validate and unwrap an incoming XEP-0280 carbon message.
 * Enforces XEP-0280 §9 security check: outer 'from' MUST be absent or match our own bare JID.
 */
export function parseCarbonMessage(outerMessage: Element, ownBareJid: string): CarbonMessage | undefined {
  if (outerMessage.tagName !== "message") {
    return undefined
  }

  const outerFrom = outerMessage.getAttribute("from")
  if (outerFrom && outerFrom !== ownBareJid) {
    // Reject spoofed carbon from an external JID (XEP-0280 §9)
    return undefined
  }

  const directChildren = Array.from(outerMessage.childNodes).filter(isElement)
  const wrapper = directChildren.find(
    (c) => (c.tagName === "sent" || c.tagName === "received") && c.getAttribute("xmlns") === Namespaces.CARBONS
  )
  if (!wrapper) {
    return undefined
  }

  const forwarded = parseForwarded(wrapper)
  if (!forwarded || forwarded.stanza.tagName !== "message") {
    return undefined
  }

  const inner = forwarded.stanza
  const bodyEl = inner.getElementsByTagName("body").item(0)

  return {
    direction: wrapper.tagName as "sent" | "received",
    message: inner,
    ...(forwarded.delay ? { delay: forwarded.delay } : {}),
    from: inner.getAttribute("from") ?? undefined,
    to: inner.getAttribute("to") ?? undefined,
    id: inner.getAttribute("id") ?? undefined,
    type: inner.getAttribute("type") ?? undefined,
    body: bodyEl?.textContent ?? undefined,
  }
}

export class CarbonsPlugin {
  private _enabled = false
  private listeners = new Set<(carbon: CarbonMessage) => void>()
  private cleanups: Array<() => void> = []

  constructor(
    private connection: XMPPConnection,
    private options: CarbonsPluginOptions = {}
  ) {
    if (options.onCarbon) {
      this.listeners.add(options.onCarbon)
    }

    this.cleanups.push(
      this.connection.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (el) => {
        if (!this.connection.jid) {
          return
        }
        const ownBareJid = getBareJidFromJid(this.connection.jid)
        const carbon = parseCarbonMessage(el, ownBareJid)
        if (!carbon) {
          return
        }
        for (const listener of this.listeners) {
          listener(carbon)
        }
      })
    )

    if (options.autoEnable !== false) {
      this.cleanups.push(
        this.connection.onConnectionStatusChange(async (status) => {
          if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
            this._enabled = false
            return
          }
          if (status === XMPPConnectionState.Connected) {
            if (this.connection.context.sasl2Result?.carbonsEnabled) {
              this._enabled = true
              return
            }
            try {
              if (this.options.disco && this.connection.context.domain) {
                const supported = await this.options.disco.hasFeature(this.connection.context.domain, Namespaces.CARBONS)
                if (!supported) {
                  return
                }
              }
              await this.enable()
            } catch (error) {
              this._enabled = false
              console.error("Failed to enable Message Carbons:", error)
            }
          }
        })
      )
    }
  }

  get enabled(): boolean {
    return this._enabled
  }

  async enable(): Promise<void> {
    const result = await this.connection.sendIq("set", {}, enableCarbon())
    detectErrors(result)
    this._enabled = true
  }

  async disable(): Promise<void> {
    const result = await this.connection.sendIq("set", {}, disableCarbon())
    detectErrors(result)
    this._enabled = false
  }

  onCarbon(callback: (carbon: CarbonMessage) => void): () => void {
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
    this._enabled = false
  }
}

export function withCarbons(connection: XMPPConnection, options?: CarbonsPluginOptions): XMPPConnection {
  new CarbonsPlugin(connection, options)
  return connection
}
