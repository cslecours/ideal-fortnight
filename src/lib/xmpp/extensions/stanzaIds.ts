import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"

// XEP-0359: Unique and Stable Stanza IDs — https://xmpp.org/extensions/xep-0359.html

export interface StanzaId {
  id: string
  by: string
}

export interface ParsedStanzaIds {
  originId?: string
  stanzaIds: StanzaId[]
}

/**
 * Build a XEP-0359 `<origin-id xmlns="urn:xmpp:sid:0" id="..."/>` child element.
 * Generates a UUID v4 when `id` is omitted.
 */
export function originIdElement(id: string = crypto.randomUUID()): XmlElement {
  return h("origin-id", { xmlns: Namespaces.SID, id })
}

/**
 * Build a XEP-0359 `<stanza-id xmlns="urn:xmpp:sid:0" id="..." by="..."/>` child element.
 */
export function stanzaIdElement(id: string, by: string): XmlElement {
  return h("stanza-id", { xmlns: Namespaces.SID, id, by })
}

/**
 * Parse direct-child `<origin-id>` and `<stanza-id>` elements under `urn:xmpp:sid:0` from a stanza.
 */
export function parseStanzaIds(message: Element): ParsedStanzaIds {
  let originId: string | undefined
  const stanzaIds: StanzaId[] = []

  for (const child of Array.from(message.childNodes)) {
    if (!isElement(child) || child.getAttribute("xmlns") !== Namespaces.SID) {
      continue
    }
    if (child.tagName === "origin-id" && originId === undefined) {
      const id = child.getAttribute("id")
      if (id) {
        originId = id
      }
    } else if (child.tagName === "stanza-id") {
      const id = child.getAttribute("id")
      const by = child.getAttribute("by")
      if (id && by) {
        stanzaIds.push({ id, by })
      }
    }
  }

  return {
    ...(originId !== undefined ? { originId } : {}),
    stanzaIds,
  }
}

/**
 * Enforce XEP-0359 §5 security rule: only trust a `<stanza-id>` whose `by` attribute matches
 * the expected archive JID (own bare JID for 1:1 messages, room bare JID for MUC messages).
 */
export function getTrustedStanzaId(message: Element, expectedArchiveJid: string): string | undefined {
  const normalizedExpected = getBareJidFromJid(expectedArchiveJid)
  const { stanzaIds } = parseStanzaIds(message)
  return stanzaIds.find((entry) => entry.by === normalizedExpected)?.id
}
