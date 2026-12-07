import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0421: Anonymous unique occupant identifiers for MUCs — https://xmpp.org/extensions/xep-0421.html

/** Build a XEP-0421 `<occupant-id xmlns="urn:xmpp:occupant-id:0" id="..."/>` element. */
export function occupantIdElement(id: string): XmlElement {
  return h("occupant-id", { xmlns: Namespaces.OCCUPANT_ID, id })
}

/**
 * Parse a XEP-0421 `<occupant-id xmlns="urn:xmpp:occupant-id:0" id="..."/>` direct child
 * from a MUC `<message>`, `<presence>`, or `<moderated>` element.
 */
export function parseOccupantId(parent: Element): string | undefined {
  for (const child of Array.from(parent.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "occupant-id" && child.getAttribute("xmlns") === Namespaces.OCCUPANT_ID) {
      const id = child.getAttribute("id")
      if (id) {
        return id
      }
    }
  }
  return undefined
}
