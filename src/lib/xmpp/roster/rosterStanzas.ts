import { createElement as h } from "../../xml/createElement.js"
import type { XmlNode } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"
import { queryStanzaPart } from "../stanza.js"

const rosterQuery = (children?: XmlNode, ver?: string) =>
  queryStanzaPart({ xmlns: Namespaces.ROSTER, ...(ver !== undefined ? { ver } : {}) }, children)

export const rosterGet = (ver?: string) => rosterQuery(undefined, ver)

export const rosterSet = (jid: string, name?: string, subscription?: string, groups?: string[]) => {
  const groupElements = groups?.map((g) => h("group", {}, g))
  return rosterQuery(h("item", { jid, subscription, name }, groupElements && groupElements.length > 0 ? groupElements : undefined))
}
