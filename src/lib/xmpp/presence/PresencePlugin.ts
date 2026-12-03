import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { parseJid } from "../jid"
import { Namespaces } from "../namespaces"
import type { XMPPPluginAPI } from "../XMPP.api"
import { XMPPConnectionState } from "../XMPPConnection"

// RFC 6121 §4: Exchanging Presence Information

export type PresenceShow = "chat" | "away" | "dnd" | "xa"

export type PresenceType = "available" | "unavailable" | "subscribe" | "subscribed" | "unsubscribe" | "unsubscribed" | "probe" | "error"

export interface PresenceInfo {
  from: string
  bareJid: string
  resource?: string
  type: PresenceType
  show?: PresenceShow
  status?: string
  priority?: number
  raw: Element
}

const VALID_SHOW = new Set<string>(["chat", "away", "dnd", "xa"])
const VALID_TYPES = new Set<string>([
  "available",
  "unavailable",
  "subscribe",
  "subscribed",
  "unsubscribe",
  "unsubscribed",
  "probe",
  "error",
])

export function parsePresence(element: Element): PresenceInfo | undefined {
  if (element.tagName !== "presence") {
    return undefined
  }
  const from = element.getAttribute("from")
  if (!from) {
    return undefined
  }

  const rawType = element.getAttribute("type")
  const type = (rawType && VALID_TYPES.has(rawType) ? rawType : "available") as PresenceType

  const children = Array.from(element.childNodes).filter(isElement)
  const showText = children.find((c) => c.tagName === "show")?.textContent?.trim()
  const show = showText && VALID_SHOW.has(showText) ? (showText as PresenceShow) : undefined
  const status = children.find((c) => c.tagName === "status")?.textContent ?? undefined
  const priorityText = children.find((c) => c.tagName === "priority")?.textContent?.trim()
  const parsedPriority = priorityText !== undefined ? Number.parseInt(priorityText, 10) : Number.NaN
  const priority = Number.isNaN(parsedPriority) ? undefined : parsedPriority

  const { bare, resource } = parseJid(from)

  return {
    from,
    bareJid: bare,
    ...(resource !== undefined ? { resource } : {}),
    type,
    ...(show !== undefined ? { show } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(priority !== undefined ? { priority } : {}),
    raw: element,
  }
}

const SHOW_RANK: Record<string, number> = {
  chat: 5,
  available: 4,
  away: 3,
  xa: 2,
  dnd: 1,
}

export class PresencePlugin {
  private resourcesByBareJid = new Map<string, Map<string, PresenceInfo>>()
  private presenceListeners = new Set<(presence: PresenceInfo) => void>()
  private subscriptionListeners = new Set<(fromBareJid: string, status: string | undefined, presence: PresenceInfo) => void>()
  private cleanups: Array<() => void> = []

  constructor(private xmpp: XMPPPluginAPI) {
    this.cleanups.push(
      this.xmpp.on({ tagName: "presence", xmlns: Namespaces.CLIENT }, (el) => {
        const info = parsePresence(el)
        if (!info) {
          return
        }

        const key = info.resource ?? ""
        if (info.type === "available") {
          let resourceMap = this.resourcesByBareJid.get(info.bareJid)
          if (!resourceMap) {
            resourceMap = new Map()
            this.resourcesByBareJid.set(info.bareJid, resourceMap)
          }
          resourceMap.set(key, info)
        } else if (info.type === "unavailable") {
          const resourceMap = this.resourcesByBareJid.get(info.bareJid)
          if (resourceMap) {
            resourceMap.delete(key)
            if (resourceMap.size === 0) {
              this.resourcesByBareJid.delete(info.bareJid)
            }
          }
        } else if (info.type === "subscribe") {
          for (const listener of this.subscriptionListeners) {
            listener(info.bareJid, info.status, info)
          }
        }

        for (const listener of this.presenceListeners) {
          listener(info)
        }
      })
    )

    this.cleanups.push(
      this.xmpp.onConnectionStatusChange((status) => {
        if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
          this.resourcesByBareJid.clear()
        }
      })
    )
  }

  /** Send available presence (RFC 6121 §4.2, omitting the 'type' attribute). */
  setPresence(options: { show?: PresenceShow; status?: string; priority?: number; to?: string } = {}): void {
    const children: XmlElement[] = []
    if (options.show) {
      children.push(createElement("show", {}, options.show))
    }
    if (options.status !== undefined) {
      children.push(createElement("status", {}, options.status))
    }
    if (options.priority !== undefined) {
      children.push(createElement("priority", {}, `${options.priority}`))
    }
    this.xmpp.sendPresence(options.to ? { to: options.to } : undefined, children.length > 0 ? children : undefined)
  }

  /** Send unavailable presence (RFC 6121 §4.5). */
  setUnavailable(status?: string, to?: string): void {
    this.xmpp.sendPresence(
      { type: "unavailable", ...(to ? { to } : {}) },
      status !== undefined ? createElement("status", {}, status) : undefined
    )
  }

  /** Return all currently online resources for a bare JID, sorted by priority then availability rank. */
  getResources(bareJid: string): PresenceInfo[] {
    const resourceMap = this.resourcesByBareJid.get(bareJid)
    if (!resourceMap) {
      return []
    }
    return Array.from(resourceMap.values()).sort((a, b) => {
      const prioDiff = (b.priority ?? 0) - (a.priority ?? 0)
      if (prioDiff !== 0) return prioDiff
      const rankA = SHOW_RANK[a.show ?? "available"] ?? 0
      const rankB = SHOW_RANK[b.show ?? "available"] ?? 0
      return rankB - rankA
    })
  }

  getBestPresence(bareJid: string): PresenceInfo | undefined {
    return this.getResources(bareJid)[0]
  }

  isOnline(bareJid: string): boolean {
    return (this.resourcesByBareJid.get(bareJid)?.size ?? 0) > 0
  }

  onPresence(callback: (presence: PresenceInfo) => void): () => void {
    this.presenceListeners.add(callback)
    return () => {
      this.presenceListeners.delete(callback)
    }
  }

  onSubscriptionRequest(callback: (fromBareJid: string, status: string | undefined, presence: PresenceInfo) => void): () => void {
    this.subscriptionListeners.add(callback)
    return () => {
      this.subscriptionListeners.delete(callback)
    }
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.presenceListeners.clear()
    this.subscriptionListeners.clear()
    this.resourcesByBareJid.clear()
  }
}
