import { getDummyXMLDomDocument, getXmlSerializer } from "./shims"
import type { XmlNode } from "./xmlElement"

const XMLNS_NS = "http://www.w3.org/2000/xmlns/"

export function createDocumentElement(
  stanza: XmlNode,
  doc = getDummyXMLDomDocument(),
  parentNs: string | null = null
): Element | Text | (Element | Text)[] {
  if (typeof stanza === "string") {
    return doc.createTextNode(stanza)
  }
  if (Array.isArray(stanza)) {
    return stanza.map((s) => createDocumentElement(s, doc, parentNs) as Element | Text)
  }

  const { tagName, attrs, children } = stanza
  const hasPrefix = tagName.includes(":")
  const prefix = hasPrefix ? tagName.slice(0, tagName.indexOf(":")) : null
  const prefixNs = prefix ? attrs?.[`xmlns:${prefix}`] : undefined
  const defaultNs = !hasPrefix ? (attrs?.xmlns ?? parentNs) : null
  const elementNs = hasPrefix ? (prefixNs ?? null) : defaultNs
  const nextParentNs = attrs?.xmlns ?? parentNs

  const element = elementNs ? doc.createElementNS(elementNs, tagName) : doc.createElement(tagName)
  if (attrs) {
    Object.entries(attrs).forEach(([attr, value]) => {
      if (value !== undefined) {
        if (attr === "xmlns" || attr.startsWith("xmlns:")) {
          element.setAttributeNS(XMLNS_NS, attr, value.toString())
        } else {
          element.setAttribute(attr, value.toString())
        }
      }
    })
  }

  if (children) {
    const childrenElements = createDocumentElement(children, doc, nextParentNs)
    if (Array.isArray(childrenElements)) {
      childrenElements.forEach((child) => {
        element.appendChild(child)
      })
    } else {
      element.appendChild(childrenElements)
    }
  }

  return element
}

export function render(stanza: XmlNode) {
  const doc = getDummyXMLDomDocument()
  const serializer = getXmlSerializer()

  const result = createDocumentElement(stanza, doc)
  if (Array.isArray(result)) {
    return result.map((c) => serializer.serializeToString(c)).join("")
  }

  return serializer.serializeToString(result)
}
