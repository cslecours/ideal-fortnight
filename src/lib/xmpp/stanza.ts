import { createElement as h } from "../xml/createElement.js"
import type { XmlAttributes, XmlNode } from "../xml/xmlElement.js"
import { Namespaces } from "./namespaces.js"
import type { DefinedConditions, ErrorType } from "./xmpp.errors.js"

export type IqStanzaAttrs = { id?: string; to?: string; from?: string }
export function iqStanza(type: "set" | "get" | "result" | "error", attrs: IqStanzaAttrs, children?: XmlNode) {
  return h("iq", { type, xmlns: Namespaces.CLIENT, ...attrs }, children)
}

export function iqResultStanza(attrs: IqStanzaAttrs, children?: XmlNode) {
  return iqStanza("result", attrs, children)
}

export function iqErrorStanza(attrs: IqStanzaAttrs, errorType: ErrorType, condition: DefinedConditions) {
  return iqStanza("error", attrs, h("error", { type: errorType }, h(condition, { xmlns: Namespaces.STANZAS })))
}

export function presenceStanza(attrs?: XmlAttributes, children?: XmlNode) {
  return h("presence", { xmlns: Namespaces.CLIENT, ...attrs }, children)
}

type CapsAttrs = { hash: "sha-1"; node: string; ver: string }
export function capabilitiesStanzaPart({ hash, node, ver }: CapsAttrs) {
  return h("c", { xmlns: Namespaces.CAPS, hash, node, ver })
}

export function queryStanzaPart(attrs: { xmlns: string; [s: string]: string | undefined }, children?: XmlNode) {
  return h("query", attrs, children)
}
