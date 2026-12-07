import { fromElement } from "../../xml/fromElement.js"
import { findChildElement, getChildElements, getChildText } from "../../xml/parseXml.js"
import { BaseXMPPPlugin, ListenerSet, type Unsubscribe } from "../BasePlugin.js"
import { getBareJidFromJid, getResourceFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { getRoomsSubscriptions, type MucSubSubscriptionType, subscribeToRoom, unsubscribeFromRoom } from "./queries.js"

const MUCSUB_NODE_PREFIX = `${Namespaces.MUCSUB_NODES}:`

export interface MucSubMessagePayload {
  from?: string
  to?: string
  id?: string
  type?: string
  nick?: string
  body?: string
  subject?: string
}

export interface MucSubEvent {
  roomJid: string
  node: MucSubSubscriptionType
  itemId?: string
  stanza: Element
  message?: MucSubMessagePayload
  raw: Element
}

/**
 * Unwrap inbound ejabberd MucSub event messages (`urn:xmpp:mucsub:nodes:*`) wrapped inside
 * `<event xmlns="http://jabber.org/protocol/pubsub#event">` or `<event xmlns="urn:xmpp:mucsub:0">`.
 */
export function parseMucSubEvents(element: Element): MucSubEvent[] {
  if (element.tagName !== "message") {
    return []
  }

  const eventEl = findChildElement(element, "event", Namespaces.PUBSUB_EVENT) ?? findChildElement(element, "event", Namespaces.MUCSUB)
  if (!eventEl) {
    return []
  }

  const outerFrom = element.getAttribute("from")
  const events: MucSubEvent[] = []

  for (const itemsEl of getChildElements(eventEl, "items")) {
    const nodeAttr = itemsEl.getAttribute("node")
    if (!nodeAttr?.startsWith(MUCSUB_NODE_PREFIX)) {
      continue
    }

    const node = nodeAttr.slice(MUCSUB_NODE_PREFIX.length) as MucSubSubscriptionType
    for (const itemEl of getChildElements(itemsEl, "item")) {
      const stanza = getChildElements(itemEl)[0]
      if (!stanza) {
        continue
      }

      const itemId = itemEl.getAttribute("id") ?? undefined
      const stanzaFrom = stanza.getAttribute("from") ?? undefined
      const roomJid = outerFrom ? getBareJidFromJid(outerFrom) : stanzaFrom ? getBareJidFromJid(stanzaFrom) : ""

      let message: MucSubMessagePayload | undefined
      if (stanza.tagName === "message") {
        const body = getChildText(stanza, "body")
        const subject = getChildText(stanza, "subject")
        const nick = stanzaFrom ? getResourceFromJid(stanzaFrom) : undefined
        message = {
          ...(stanzaFrom !== undefined ? { from: stanzaFrom } : {}),
          ...(stanza.getAttribute("to") ? { to: stanza.getAttribute("to") ?? undefined } : {}),
          ...(stanza.getAttribute("id") ? { id: stanza.getAttribute("id") ?? undefined } : {}),
          ...(stanza.getAttribute("type") ? { type: stanza.getAttribute("type") ?? undefined } : {}),
          ...(nick !== undefined ? { nick } : {}),
          ...(body !== undefined ? { body } : {}),
          ...(subject !== undefined ? { subject } : {}),
        }
      }

      events.push({
        roomJid,
        node,
        ...(itemId !== undefined ? { itemId } : {}),
        stanza,
        ...(message !== undefined ? { message } : {}),
        raw: element,
      })
    }
  }

  return events
}

export interface MucSubPluginOptions {
  mucDomain?: string
}

export class MucSubPlugin extends BaseXMPPPlugin {
  private eventListeners = new ListenerSet<[event: MucSubEvent]>()

  public constructor(
    private xmpp: XMPPPluginAPI,
    private options: MucSubPluginOptions = {}
  ) {
    super()
    this.addCleanup(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (el) => {
        for (const event of parseMucSubEvents(el)) {
          this.eventListeners.emit(event)
        }
      })
    )
  }

  private resolveMucDomain(override?: string): string {
    const domain = override ?? this.options.mucDomain ?? (this.xmpp.context.domain ? `conference.${this.xmpp.context.domain}` : undefined)
    if (!domain) {
      throw new Error("MUC domain is not configured")
    }
    return domain
  }

  async subscribeToMucSub(roomJid: string, nick?: string, nodes?: MucSubSubscriptionType[]) {
    return this.xmpp.sendIq("set", { to: roomJid }, subscribeToRoom(nick, nodes))
  }

  async unsubscribeFromMucSub(roomJid: string) {
    return this.xmpp.sendIq("set", { to: roomJid }, unsubscribeFromRoom())
  }

  async getSubscriptions(mucDomain?: string) {
    return this.xmpp.sendIq("get", { to: this.resolveMucDomain(mucDomain) }, getRoomsSubscriptions())
  }

  async getRooms(mucDomain?: string) {
    const result = await this.xmpp.sendIq("get", { to: this.resolveMucDomain(mucDomain) }, getRoomsSubscriptions())
    return fromElement(result)
  }

  onEvent(callback: (event: MucSubEvent) => void): Unsubscribe {
    return this.eventListeners.add(callback)
  }

  protected override onDispose(): void {
    this.eventListeners.clear()
  }
}
