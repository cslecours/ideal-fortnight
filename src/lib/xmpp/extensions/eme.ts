import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0380: Explicit Message Encryption — https://xmpp.org/extensions/xep-0380.html

export const EME_NAMESPACES = {
  OMEMO_2: Namespaces.OMEMO,
  OMEMO_LEGACY: "eu.siacs.conversations.axolotl",
  OPENPGP: "urn:xmpp:openpgp:0",
  OTR: "urn:xmpp:otr:0",
} as const

export interface ExplicitMessageEncryption {
  namespace: string
  name?: string
}

/**
 * Build a XEP-0380 `<encryption xmlns="urn:xmpp:eme:0" namespace="..." name="..."/>` element.
 */
export function emeElement(namespace: string, name?: string): XmlElement {
  return h("encryption", {
    xmlns: Namespaces.EME,
    namespace,
    ...(name ? { name } : {}),
  })
}

/**
 * Parse a direct-child XEP-0380 `<encryption xmlns="urn:xmpp:eme:0"/>` element from a message stanza.
 */
export function parseEme(message: Element): ExplicitMessageEncryption | undefined {
  const el = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "encryption" && n.getAttribute("xmlns") === Namespaces.EME
  )
  if (!el) {
    return undefined
  }
  const namespace = el.getAttribute("namespace")
  if (!namespace) {
    return undefined
  }
  const name = el.getAttribute("name") ?? undefined
  return {
    namespace,
    ...(name ? { name } : {}),
  }
}
