import { createElement as h } from "../../xml/createElement"
import type { XmlNode } from "../../xml/xmlElement"
import { Namespaces } from "./../namespaces"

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

export function sessionStanza() {
  return h("session", { xmlns: Namespaces.SESSION })
}
