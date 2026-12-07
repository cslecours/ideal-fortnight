import { createElement as h } from "../../xml/createElement.js"
import type { XmlNode } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

export function openStanza(to: string) {
  return h("open", { xmlns: Namespaces.FRAMING, to, version: "1.0", "xml:lang": "en" })
}

export function closeStanza() {
  return h("close", { xmlns: Namespaces.FRAMING })
}

export function authStanza(mechanism: string, children?: XmlNode) {
  return h("auth", { xmlns: Namespaces.SASL, mechanism }, children)
}

export function authResponseStanza(response: string) {
  return h("response", { xmlns: Namespaces.SASL }, response)
}

export function bindStanza(resource?: string) {
  return h("bind", { xmlns: Namespaces.BIND }, resource ? h("resource", {}, resource) : undefined)
}
