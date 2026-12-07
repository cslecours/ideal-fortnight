import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"

// XEP-0308: Last Message Correction — https://xmpp.org/extensions/xep-0308.html

export interface MessageCorrection {
  replaceId: string
  from?: string
  body?: string
}

/** Build a XEP-0308 `<replace xmlns="urn:xmpp:message-correct:0" id="..."/>` element. */
export function replaceElement(id: string): XmlElement {
  return h("replace", { xmlns: Namespaces.MESSAGE_CORRECT, id })
}

/** Parse a XEP-0308 correction from a `<message>` stanza. */
export function parseMessageCorrection(message: Element): MessageCorrection | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const replaceEl = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "replace" && n.getAttribute("xmlns") === Namespaces.MESSAGE_CORRECT
  )
  const replaceId = replaceEl?.getAttribute("id")
  if (!replaceId) {
    return undefined
  }
  const from = message.getAttribute("from") ?? undefined
  const bodyEl = Array.from(message.childNodes).find((n): n is Element => isElement(n) && n.tagName === "body")
  const body = bodyEl?.textContent ?? undefined
  return {
    replaceId,
    ...(from !== undefined ? { from } : {}),
    ...(body !== undefined ? { body } : {}),
  }
}

/**
 * Validate XEP-0308 §4 sender authorization rule (with optional XEP-0421 occupant-id support):
 * - For 1:1 chats, bare JIDs MUST match.
 * - For MUC groupchats:
 *   - If both `originalOccupantId` and `correctionOccupantId` are provided, they MUST match
 *     (and the bare room JID MUST match), allowing corrections across nick changes per XEP-0421 §5.
 *   - Otherwise, full occupant JIDs (`room@service/nick`) MUST match.
 */
export function isValidCorrectionSender(
  originalFrom: string,
  correctionFrom: string,
  options: { isGroupchat?: boolean; originalOccupantId?: string; correctionOccupantId?: string } = {}
): boolean {
  if (!originalFrom || !correctionFrom) {
    return false
  }
  if (options.isGroupchat) {
    if (options.originalOccupantId && options.correctionOccupantId) {
      return (
        getBareJidFromJid(originalFrom) === getBareJidFromJid(correctionFrom) && options.originalOccupantId === options.correctionOccupantId
      )
    }
    return originalFrom === correctionFrom
  }
  return getBareJidFromJid(originalFrom) === getBareJidFromJid(correctionFrom)
}
