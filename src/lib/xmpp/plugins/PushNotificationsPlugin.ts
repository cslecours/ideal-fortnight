import { createElement as h } from "../../xml/createElement.js"
import { findChildElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { buildSubmitForm, getFieldValue, parseDataForms } from "../extensions/dataForms.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"

// XEP-0357: Push Notifications — https://xmpp.org/extensions/xep-0357.html

export type PushPublishOptions = Record<string, string | string[] | boolean | undefined>

export interface PushRegistration {
  jid: string
  node: string
  publishOptions?: PushPublishOptions
}

export interface PushNotificationSummary {
  messageCount?: number
  pendingSubscriptionCount?: number
  lastMessageSender?: string
  lastMessageBody?: string
}

export interface PushNotificationsPluginOptions {
  /** Optional DiscoPlugin used by `isSupported()` to check `urn:xmpp:push:0` on the user's account. */
  disco?: DiscoPlugin
  /** Invoked whenever push notifications are enabled or disabled by this plugin. */
  onEnabledChange?: (enabled: boolean) => void
}

/**
 * Build a XEP-0357 `<enable xmlns="urn:xmpp:push:0" jid="..." node="...">` element,
 * with an optional XEP-0004 `pubsub#publish-options` submit form.
 */
export function enablePushElement(jid: string, node: string, publishOptions?: PushPublishOptions): XmlElement {
  const hasOptions = publishOptions && Object.values(publishOptions).some((v) => v !== undefined)
  const form = hasOptions ? buildSubmitForm(Namespaces.PUBSUB_PUBLISH_OPTIONS, publishOptions) : undefined
  return h("enable", { xmlns: Namespaces.PUSH, jid, node }, form)
}

/**
 * Build a XEP-0357 `<disable xmlns="urn:xmpp:push:0" jid="..." [node="..."]/>` element.
 * Omit `node` to disable all push nodes registered under `jid` (XEP-0357 §6).
 */
export function disablePushElement(jid: string, node?: string): XmlElement {
  return h("disable", {
    xmlns: Namespaces.PUSH,
    jid,
    ...(node !== undefined ? { node } : {}),
  })
}

/**
 * Parse a XEP-0357 `<notification xmlns="urn:xmpp:push:0">` payload containing a
 * `urn:xmpp:push:summary` XEP-0004 Data Form.
 */
export function parsePushNotification(element: Element): PushNotificationSummary | undefined {
  const notifEl =
    element.tagName === "notification" && element.getAttribute("xmlns") === Namespaces.PUSH
      ? element
      : findChildElement(element, "notification", Namespaces.PUSH)
  if (!notifEl) {
    return undefined
  }

  const form = parseDataForms(notifEl).find((f) => f.formType === Namespaces.PUSH_SUMMARY)
  if (!form) {
    return {}
  }

  const msgCountRaw = getFieldValue(form, "message-count")
  const subCountRaw = getFieldValue(form, "pending-subscription-count")
  const msgCount = msgCountRaw !== undefined ? Number.parseInt(msgCountRaw, 10) : Number.NaN
  const subCount = subCountRaw !== undefined ? Number.parseInt(subCountRaw, 10) : Number.NaN
  const lastMessageSender = getFieldValue(form, "last-message-sender")
  const lastMessageBody = getFieldValue(form, "last-message-body")

  return {
    ...(!Number.isNaN(msgCount) ? { messageCount: msgCount } : {}),
    ...(!Number.isNaN(subCount) ? { pendingSubscriptionCount: subCount } : {}),
    ...(lastMessageSender !== undefined ? { lastMessageSender } : {}),
    ...(lastMessageBody !== undefined ? { lastMessageBody } : {}),
  }
}

export class PushNotificationsPlugin extends BaseXMPPPlugin {
  private readonly disco?: DiscoPlugin
  private registration?: PushRegistration
  private enabledListeners = new ListenerSet<[enabled: boolean]>()

  constructor(
    private xmpp: XMPPPluginAPI,
    options: PushNotificationsPluginOptions = {}
  ) {
    super()
    this.disco = options.disco
    if (options.onEnabledChange) {
      this.enabledListeners.add(options.onEnabledChange)
    }
  }

  get isEnabled(): boolean {
    return this.registration !== undefined
  }

  get activeRegistration(): PushRegistration | undefined {
    return this.registration
  }

  /**
   * Discover whether the user's XMPP server supports XEP-0357 Push Notifications (`urn:xmpp:push:0`)
   * by querying `disco#info` on the user's bare JID (XEP-0357 §4).
   */
  async isSupported(targetJid?: string): Promise<boolean> {
    if (!this.disco) {
      throw new Error("DiscoPlugin is required to check XEP-0357 Push Notifications support")
    }
    const jid = targetJid ?? (this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : this.xmpp.context.domain)
    if (!jid) {
      throw new Error("Cannot check push support without a target JID or active connection")
    }
    const caps = await this.disco.sendDiscoInfoQuery(jid)
    return caps.features.includes(Namespaces.PUSH)
  }

  /**
   * Enable XEP-0357 Push Notifications for the given App Server `jid` and PubSub `node`,
   * optionally passing `publishOptions` (e.g. `{ secret: "...", service: "apns", device_id: "..." }`).
   */
  async enable(jid: string, node: string, publishOptions?: PushPublishOptions): Promise<void> {
    await this.xmpp.sendIq("set", {}, enablePushElement(jid, node, publishOptions))
    this.registration = {
      jid,
      node,
      ...(publishOptions ? { publishOptions } : {}),
    }
    this.enabledListeners.emit(true)
  }

  /**
   * Disable XEP-0357 Push Notifications.
   * - Pass `(jid, node)` to disable a specific node.
   * - Pass `(jid)` to disable all nodes on that push service JID (XEP-0357 §6).
   * - Pass no arguments to disable the currently active registration tracked by this plugin.
   */
  async disable(jid?: string, node?: string): Promise<void> {
    const targetJid = jid ?? this.registration?.jid
    if (!targetJid) {
      throw new Error("No push service JID provided and no active push registration found")
    }
    const targetNode = jid === undefined ? this.registration?.node : node
    await this.xmpp.sendIq("set", {}, disablePushElement(targetJid, targetNode))

    if (this.registration && this.registration.jid === targetJid && (targetNode === undefined || this.registration.node === targetNode)) {
      this.registration = undefined
      this.enabledListeners.emit(false)
    }
  }

  onEnabledChange(callback: (enabled: boolean) => void): () => void {
    return this.enabledListeners.add(callback)
  }

  protected override onDispose(): void {
    this.enabledListeners.clear()
    this.registration = undefined
  }
}
