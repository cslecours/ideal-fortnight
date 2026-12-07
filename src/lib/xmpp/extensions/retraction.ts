import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"
import { occupantIdElement, parseOccupantId } from "./occupantId.js"
import { parseStanzaIds } from "./stanzaIds.js"

// XEP-0424: Message Retraction — https://xmpp.org/extensions/xep-0424.html
// XEP-0425: Moderated Message Retraction — https://xmpp.org/extensions/xep-0425.html

export interface MessageModerationInfo {
  /** JID of the moderator who retracted the message (when provided by the MUC service). */
  by?: string
  /** XEP-0421 anonymous occupant ID of the moderator (when provided by the MUC service). */
  occupantId?: string
}

export interface MessageRetraction {
  id: string
  from?: string
  /** True when parsed from a MAM `<retracted/>` tombstone instead of a live `<retract/>` message. */
  isTombstone: boolean
  stamp?: Date
  /** Present when the retraction was performed by a MUC moderator (XEP-0425). */
  moderated?: MessageModerationInfo
  /** Optional moderation/retraction reason text (XEP-0425). */
  reason?: string
}

/** Build a XEP-0424 `<retract xmlns="urn:xmpp:message-retract:1" id="..."/>` element. */
export function retractElement(messageId: string): XmlElement {
  return h("retract", { xmlns: Namespaces.RETRACT, id: messageId })
}

/**
 * Build a XEP-0425 `<moderate xmlns="urn:xmpp:message-moderate:1" id="..."><retract xmlns="urn:xmpp:message-retract:1"/>...</moderate>`
 * payload for a moderator's IQ `set` request targeting `stanzaId`.
 */
export function moderateMessageElement(stanzaId: string, reason?: string): XmlElement {
  const children: XmlElement[] = [h("retract", { xmlns: Namespaces.RETRACT })]
  if (reason) {
    children.push(h("reason", {}, reason))
  }
  return h("moderate", { xmlns: Namespaces.MESSAGE_MODERATE, id: stanzaId }, children)
}

/**
 * Build a XEP-0425 moderated `<retract/>` broadcast element (useful for testing or MUC components).
 */
export function moderatedRetractElement(stanzaId: string, options: { by?: string; occupantId?: string; reason?: string } = {}): XmlElement {
  const moderatedChildren = options.occupantId ? [occupantIdElement(options.occupantId)] : undefined
  const children: XmlElement[] = [
    h(
      "moderated",
      {
        xmlns: Namespaces.MESSAGE_MODERATE,
        ...(options.by ? { by: options.by } : {}),
      },
      moderatedChildren
    ),
  ]
  if (options.reason) {
    children.push(h("reason", {}, options.reason))
  }
  return h("retract", { xmlns: Namespaces.RETRACT, id: stanzaId }, children)
}

function parseModerationDetails(retractEl: Element): { moderated?: MessageModerationInfo; reason?: string } {
  let moderated: MessageModerationInfo | undefined
  let reason: string | undefined

  for (const child of Array.from(retractEl.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "moderated" && child.getAttribute("xmlns") === Namespaces.MESSAGE_MODERATE) {
      const by = child.getAttribute("by") ?? undefined
      const occupantId = parseOccupantId(child)
      moderated = {
        ...(by !== undefined ? { by } : {}),
        ...(occupantId !== undefined ? { occupantId } : {}),
      }
      if (!reason) {
        const nestedReason = Array.from(child.childNodes).find((n): n is Element => isElement(n) && n.tagName === "reason")
        if (nestedReason?.textContent) {
          reason = nestedReason.textContent
        }
      }
    } else if (child.tagName === "reason" && child.textContent) {
      reason = child.textContent
    }
  }

  return {
    ...(moderated !== undefined ? { moderated } : {}),
    ...(reason !== undefined ? { reason } : {}),
  }
}

/**
 * Parse a XEP-0424 `<retract/>` (live retraction) or `<retracted/>` (MAM tombstone),
 * including optional XEP-0425 `<moderated/>` metadata and `<reason/>`, from a `<message>` stanza.
 */
export function parseRetraction(message: Element): MessageRetraction | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }

  const from = message.getAttribute("from") ?? undefined
  for (const child of Array.from(message.childNodes)) {
    if (!isElement(child) || child.getAttribute("xmlns") !== Namespaces.RETRACT) {
      continue
    }
    if (child.tagName === "retract") {
      const id = child.getAttribute("id")
      if (!id) continue
      const { moderated, reason } = parseModerationDetails(child)
      return {
        id,
        ...(from !== undefined ? { from } : {}),
        isTombstone: false,
        ...(moderated !== undefined ? { moderated } : {}),
        ...(reason !== undefined ? { reason } : {}),
      }
    }
    if (child.tagName === "retracted") {
      const id = child.getAttribute("id") ?? parseStanzaIds(message).stanzaIds[0]?.id ?? message.getAttribute("id") ?? undefined
      if (!id) continue
      const stampAttr = child.getAttribute("stamp")
      const stamp = stampAttr ? new Date(stampAttr) : undefined
      const { moderated, reason } = parseModerationDetails(child)
      return {
        id,
        ...(from !== undefined ? { from } : {}),
        isTombstone: true,
        ...(stamp && !Number.isNaN(stamp.getTime()) ? { stamp } : {}),
        ...(moderated !== undefined ? { moderated } : {}),
        ...(reason !== undefined ? { reason } : {}),
      }
    }
  }

  return undefined
}
