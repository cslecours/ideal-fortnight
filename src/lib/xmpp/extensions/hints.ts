import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0334: Message Processing Hints — https://xmpp.org/extensions/xep-0334.html

export type MessageProcessingHint = "no-permanent-store" | "no-store" | "no-copy" | "store"

const VALID_HINTS = new Set<string>(["no-permanent-store", "no-store", "no-copy", "store"])

export function hintElement(hint: MessageProcessingHint): XmlElement {
  return h(hint, { xmlns: Namespaces.HINTS })
}

export function noPermanentStoreHint(): XmlElement {
  return hintElement("no-permanent-store")
}

export function noStoreHint(): XmlElement {
  return hintElement("no-store")
}

export function noCopyHint(): XmlElement {
  return hintElement("no-copy")
}

export function storeHint(): XmlElement {
  return hintElement("store")
}

export function parseHints(message: Element): MessageProcessingHint[] {
  const hints: MessageProcessingHint[] = []
  for (const child of Array.from(message.childNodes)) {
    if (isElement(child) && child.getAttribute("xmlns") === Namespaces.HINTS && VALID_HINTS.has(child.tagName)) {
      hints.push(child.tagName as MessageProcessingHint)
    }
  }
  return hints
}
