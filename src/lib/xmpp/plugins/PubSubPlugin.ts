import { createElement as h } from "../../xml/createElement.js"
import { findChildElement, getChildElements, isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { buildSubmitForm } from "../extensions/dataForms.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"

// XEP-0060: Publish-Subscribe — https://xmpp.org/extensions/xep-0060.html
// XEP-0163: Personal Eventing Protocol (PEP) — https://xmpp.org/extensions/xep-0163.html

export type PubSubFormValues = Record<string, string | string[] | boolean | undefined>

export interface PubSubItem {
  id?: string
  payload?: Element
  raw: Element
}

export type PubSubEventType = "items" | "retract" | "purge" | "delete"

export interface PubSubEvent {
  type: PubSubEventType
  node: string
  from?: string
  items?: PubSubItem[]
  retractedIds?: string[]
  redirectUri?: string
  raw: Element
}

export interface PubSubGetItemsOptions {
  itemIds?: string[]
  maxItems?: number
  to?: string
}

export interface PubSubPluginOptions {
  /** Optional DiscoPlugin used for registering PEP `<node>+notify` features. */
  disco?: DiscoPlugin
}

export function parsePubSubItem(itemElement: Element): PubSubItem {
  const id = itemElement.getAttribute("id") ?? undefined
  const payload = Array.from(itemElement.childNodes).find(isElement)
  return {
    ...(id !== undefined ? { id } : {}),
    ...(payload !== undefined ? { payload } : {}),
    raw: itemElement,
  }
}

export function parsePubSubEvents(message: Element): PubSubEvent[] {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return []
  }

  const eventEl = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "event" && n.getAttribute("xmlns") === Namespaces.PUBSUB_EVENT
  )
  if (!eventEl) {
    return []
  }

  const from = message.getAttribute("from") ?? undefined
  const events: PubSubEvent[] = []

  for (const child of Array.from(eventEl.childNodes)) {
    if (!isElement(child)) {
      continue
    }
    const node = child.getAttribute("node")
    if (!node) {
      continue
    }

    if (child.tagName === "items") {
      const items: PubSubItem[] = []
      const retractedIds: string[] = []
      for (const itemNode of Array.from(child.childNodes)) {
        if (!isElement(itemNode)) continue
        if (itemNode.tagName === "item") {
          items.push(parsePubSubItem(itemNode))
        } else if (itemNode.tagName === "retract") {
          const retractedId = itemNode.getAttribute("id")
          if (retractedId) {
            retractedIds.push(retractedId)
          }
        }
      }
      if (items.length > 0) {
        events.push({
          type: "items",
          node,
          ...(from !== undefined ? { from } : {}),
          items,
          raw: message,
        })
      }
      if (retractedIds.length > 0) {
        events.push({
          type: "retract",
          node,
          ...(from !== undefined ? { from } : {}),
          retractedIds,
          raw: message,
        })
      }
    } else if (child.tagName === "purge") {
      events.push({
        type: "purge",
        node,
        ...(from !== undefined ? { from } : {}),
        raw: message,
      })
    } else if (child.tagName === "delete") {
      const redirectEl = Array.from(child.childNodes).find((n): n is Element => isElement(n) && n.tagName === "redirect")
      const redirectUri = redirectEl?.getAttribute("uri") ?? undefined
      events.push({
        type: "delete",
        node,
        ...(from !== undefined ? { from } : {}),
        ...(redirectUri !== undefined ? { redirectUri } : {}),
        raw: message,
      })
    }
  }

  return events
}

export class PubSubPlugin extends BaseXMPPPlugin {
  private nodeListeners = new Map<string, Set<(event: PubSubEvent) => void>>()
  private anyListeners = new ListenerSet<[event: PubSubEvent]>()
  private notifyCleanups = new Map<string, Array<() => void>>()
  public readonly disco?: DiscoPlugin

  constructor(
    private xmpp: XMPPPluginAPI,
    options: PubSubPluginOptions = {}
  ) {
    super()
    this.disco = options.disco

    this.addCleanup(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (message) => {
        const events = parsePubSubEvents(message)
        for (const event of events) {
          const nodeSet = this.nodeListeners.get(event.node)
          if (nodeSet) {
            for (const listener of nodeSet) {
              listener(event)
            }
          }
          this.anyListeners.emit(event)
        }
      })
    )
  }

  /**
   * Return the bare JID of the currently authenticated user, if available.
   */
  getOwnBareJid(): string | undefined {
    return this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined
  }

  /**
   * Register a PEP `<node>+notify` feature with DiscoPlugin (XEP-0163 §5).
   * Automatically released on `dispose()` unless unregistered earlier via `unregisterNotifyFeature()`.
   */
  registerNotifyFeature(node: string): Promise<string> | undefined {
    if (!this.disco) {
      return undefined
    }
    const release = this.disco.registerFeature(`${node}+notify`)
    const list = this.notifyCleanups.get(node) ?? []
    list.push(release)
    this.notifyCleanups.set(node, list)
    return this.disco.ready
  }

  /**
   * Unregister a PEP `<node>+notify` feature from DiscoPlugin.
   */
  unregisterNotifyFeature(node: string): Promise<string> | undefined {
    if (!this.disco) {
      return undefined
    }
    const list = this.notifyCleanups.get(node)
    const release = list?.pop()
    if (list && list.length === 0) {
      this.notifyCleanups.delete(node)
    }
    if (release) {
      release()
      return this.disco.ready
    }
    return this.disco.removeFeature(`${node}+notify`)
  }

  /**
   * Publish an item to a PubSub or PEP node (omit `to` to target own PEP service).
   */
  async publish(
    node: string,
    itemId: string | undefined,
    payload: XmlElement,
    publishOptions?: PubSubFormValues,
    to?: string
  ): Promise<string | undefined> {
    const itemEl = h("item", itemId !== undefined ? { id: itemId } : {}, payload)
    const pubsubChildren: XmlElement[] = [h("publish", { node }, itemEl)]

    if (publishOptions && Object.keys(publishOptions).length > 0) {
      pubsubChildren.push(h("publish-options", {}, buildSubmitForm(Namespaces.PUBSUB_PUBLISH_OPTIONS, publishOptions)))
    }

    const attrs = to ? { to } : {}
    const result = await this.xmpp.sendIq("set", attrs, h("pubsub", { xmlns: Namespaces.PUBSUB }, pubsubChildren))

    const pubsubEl = findChildElement(result, "pubsub", Namespaces.PUBSUB)
    const publishEl = pubsubEl ? findChildElement(pubsubEl, "publish") : undefined
    const returnedItem = publishEl ? findChildElement(publishEl, "item") : undefined
    return returnedItem?.getAttribute("id") ?? itemId
  }

  /**
   * Retrieve items from a PubSub or PEP node.
   */
  async getItems(node: string, options: PubSubGetItemsOptions = {}): Promise<PubSubItem[]> {
    const itemChildren = options.itemIds?.map((id) => h("item", { id }))
    const itemsAttrs: Record<string, string | undefined> = {
      node,
      ...(options.maxItems !== undefined ? { max_items: String(options.maxItems) } : {}),
    }

    const attrs = options.to ? { to: options.to } : {}
    const result = await this.xmpp.sendIq(
      "get",
      attrs,
      h("pubsub", { xmlns: Namespaces.PUBSUB }, h("items", itemsAttrs, itemChildren && itemChildren.length > 0 ? itemChildren : undefined))
    )

    const pubsubEl = findChildElement(result, "pubsub", Namespaces.PUBSUB)
    if (!pubsubEl) {
      return []
    }
    const itemsEl = findChildElement(pubsubEl, "items")
    if (!itemsEl) {
      return []
    }

    return getChildElements(itemsEl, "item").map(parsePubSubItem)
  }

  /**
   * Retract an item from a PubSub or PEP node.
   */
  async retractItem(node: string, itemId: string, notify?: boolean, to?: string): Promise<void> {
    const retractAttrs: Record<string, string | undefined> = {
      node,
      ...(notify !== undefined ? { notify: notify ? "true" : "false" } : {}),
    }
    const attrs = to ? { to } : {}
    await this.xmpp.sendIq("set", attrs, h("pubsub", { xmlns: Namespaces.PUBSUB }, h("retract", retractAttrs, h("item", { id: itemId }))))
  }

  /**
   * Delete a PubSub or PEP node (XEP-0060 §8.4, uses pubsub#owner namespace).
   */
  async deleteNode(node: string, to?: string): Promise<void> {
    const attrs = to ? { to } : {}
    await this.xmpp.sendIq("set", attrs, h("pubsub", { xmlns: Namespaces.PUBSUB_OWNER }, h("delete", { node })))
  }

  /**
   * Subscribe a JID (defaults to own bare JID) to a PubSub node. Returns `subid` if provided.
   */
  async subscribe(node: string, to?: string, jid?: string): Promise<string | undefined> {
    const subscriberJid = jid ?? (this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined)
    if (!subscriberJid) {
      throw new Error("Cannot subscribe without a JID")
    }
    const attrs = to ? { to } : {}
    const result = await this.xmpp.sendIq(
      "set",
      attrs,
      h("pubsub", { xmlns: Namespaces.PUBSUB }, h("subscribe", { node, jid: subscriberJid }))
    )

    const pubsubEl = findChildElement(result, "pubsub", Namespaces.PUBSUB)
    const subscriptionEl = pubsubEl ? findChildElement(pubsubEl, "subscription") : undefined
    return subscriptionEl?.getAttribute("subid") ?? undefined
  }

  /**
   * Unsubscribe a JID (defaults to own bare JID) from a PubSub node.
   */
  async unsubscribe(node: string, to?: string, options?: { jid?: string; subid?: string }): Promise<void> {
    const subscriberJid = options?.jid ?? (this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined)
    if (!subscriberJid) {
      throw new Error("Cannot unsubscribe without a JID")
    }
    const attrs = to ? { to } : {}
    await this.xmpp.sendIq(
      "set",
      attrs,
      h(
        "pubsub",
        { xmlns: Namespaces.PUBSUB },
        h("unsubscribe", {
          node,
          jid: subscriberJid,
          ...(options?.subid ? { subid: options.subid } : {}),
        })
      )
    )
  }

  /**
   * Create a PubSub node with optional XEP-0004 node configuration.
   */
  async createNode(node?: string, config?: PubSubFormValues, to?: string): Promise<string | undefined> {
    const children: XmlElement[] = [h("create", node ? { node } : {})]
    if (config && Object.keys(config).length > 0) {
      children.push(h("configure", {}, buildSubmitForm(Namespaces.PUBSUB_NODE_CONFIG, config)))
    }
    const attrs = to ? { to } : {}
    const result = await this.xmpp.sendIq("set", attrs, h("pubsub", { xmlns: Namespaces.PUBSUB }, children))

    const pubsubEl = findChildElement(result, "pubsub", Namespaces.PUBSUB)
    const createEl = pubsubEl ? findChildElement(pubsubEl, "create") : undefined
    return createEl?.getAttribute("node") ?? node
  }

  /**
   * Listen for PubSub/PEP event notifications on a specific node.
   */
  onEvent(node: string, callback: (event: PubSubEvent) => void): () => void {
    let set = this.nodeListeners.get(node)
    if (!set) {
      set = new Set()
      this.nodeListeners.set(node, set)
    }
    set.add(callback)
    return () => {
      set?.delete(callback)
      if (set && set.size === 0) {
        this.nodeListeners.delete(node)
      }
    }
  }

  /**
   * Listen for all PubSub/PEP event notifications across any node.
   */
  onAnyEvent(callback: (event: PubSubEvent) => void): () => void {
    return this.anyListeners.add(callback)
  }

  protected override onDispose(): void {
    for (const releases of this.notifyCleanups.values()) {
      for (const release of releases) {
        release()
      }
    }
    this.notifyCleanups.clear()
    this.nodeListeners.clear()
    this.anyListeners.clear()
  }
}
