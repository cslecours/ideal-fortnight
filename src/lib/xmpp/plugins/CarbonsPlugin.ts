import { createElement } from "../../xml/createElement.js"
import { getChildElements, getChildText } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import type { DelayInfo } from "../extensions/delay.js"
import { parseForwarded } from "../extensions/forwarding.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { XMPPConnectionState } from "../XMPPConnection.js"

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
  /** Invoked whenever Message Carbons enabled state changes. */
  onEnabledChange?: (enabled: boolean) => void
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

  const wrapper = getChildElements(outerMessage, undefined, Namespaces.CARBONS).find(
    (c) => c.tagName === "sent" || c.tagName === "received"
  )
  if (!wrapper) {
    return undefined
  }

  const forwarded = parseForwarded(wrapper)
  if (forwarded?.stanza.tagName !== "message") {
    return undefined
  }

  const inner = forwarded.stanza

  return {
    direction: wrapper.tagName as "sent" | "received",
    message: inner,
    ...(forwarded.delay ? { delay: forwarded.delay } : {}),
    from: inner.getAttribute("from") ?? undefined,
    to: inner.getAttribute("to") ?? undefined,
    id: inner.getAttribute("id") ?? undefined,
    type: inner.getAttribute("type") ?? undefined,
    body: getChildText(inner, "body"),
  }
}

export class CarbonsPlugin extends BaseXMPPPlugin {
  private _enabled = false
  private listeners = new ListenerSet<[carbon: CarbonMessage]>()
  private enabledListeners = new ListenerSet<[enabled: boolean]>()

  constructor(
    private connection: XMPPPluginAPI,
    private options: CarbonsPluginOptions = {}
  ) {
    super()
    if (options.onCarbon) {
      this.listeners.add(options.onCarbon)
    }
    if (options.onEnabledChange) {
      this.enabledListeners.add(options.onEnabledChange)
    }

    this.addCleanup(
      this.connection.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (el) => {
        if (!this.connection.jid) {
          return
        }
        const ownBareJid = getBareJidFromJid(this.connection.jid)
        const carbon = parseCarbonMessage(el, ownBareJid)
        if (!carbon) {
          return
        }
        this.listeners.emit(carbon)
      })
    )

    if (options.autoEnable !== false) {
      this.addCleanup(
        this.connection.onConnectionStatusChange(async (status) => {
          if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
            this.setEnabled(false)
            return
          }
          if (status === XMPPConnectionState.Connected) {
            if (this.connection.context.sasl2Result?.carbonsEnabled) {
              this.setEnabled(true)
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
              this.setEnabled(false)
              console.error("Failed to enable Message Carbons:", error)
            }
          }
        })
      )
    }
  }

  private setEnabled(next: boolean): void {
    if (this._enabled === next) {
      return
    }
    this._enabled = next
    this.enabledListeners.emit(next)
  }

  get enabled(): boolean {
    return this._enabled
  }

  async enable(): Promise<void> {
    await this.connection.sendIq("set", {}, enableCarbon())
    this.setEnabled(true)
  }

  async disable(): Promise<void> {
    await this.connection.sendIq("set", {}, disableCarbon())
    this.setEnabled(false)
  }

  onCarbon(callback: (carbon: CarbonMessage) => void): () => void {
    return this.listeners.add(callback)
  }

  onEnabledChange(callback: (enabled: boolean) => void): () => void {
    return this.enabledListeners.add(callback)
  }

  protected override onDispose(): void {
    this.listeners.clear()
    this.enabledListeners.clear()
    this._enabled = false
  }
}

/** @deprecated Instantiate `new CarbonsPlugin(connection, options)` or use `client.register(...)` so you can call `dispose()`. */
export function withCarbons<T extends XMPPPluginAPI>(connection: T, options?: CarbonsPluginOptions): T {
  new CarbonsPlugin(connection, options)
  return connection
}
