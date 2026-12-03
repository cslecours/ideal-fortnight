import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { Namespaces } from "../namespaces"

// XEP-0424: Message Retraction — https://xmpp.org/extensions/xep-0424.html

export interface MessageRetraction {
  id: string
  from?: string
  /** True when parsed from a MAM `<retracted/>` tombstone instead of a live `<retract/>` message. */
  isTombstone: boolean
  stamp?: Date
}

/** Build a XEP-0424 `<retract xmlns="urn:xmpp:message-retract:1" id="..."/>` element. */
export function retractElement(messageId: string): XmlElement {
  return h("retract", { xmlns: Namespaces.RETRACT, id: messageId })
}

/**
 * Parse a XEP-0424 `<retract/>` (live retraction) or `<retracted/>` (MAM tombstone)
 * from a `<message>` stanza.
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
      return {
        id,
        ...(from !== undefined ? { from } : {}),
        isTombstone: false,
      }
    }
    if (child.tagName === "retracted") {
      const id = child.getAttribute("id")
      if (!id) continue
      const stampAttr = child.getAttribute("stamp")
      const stamp = stampAttr ? new Date(stampAttr) : undefined
      return {
        id,
        ...(from !== undefined ? { from } : {}),
        isTombstone: true,
        ...(stamp && !Number.isNaN(stamp.getTime()) ? { stamp } : {}),
      }
    }
  }

  return undefined
}
