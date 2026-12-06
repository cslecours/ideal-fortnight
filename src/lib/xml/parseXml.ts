import { getXMLParser } from "./shims"

let _parser: DOMParser | undefined
function getDomParser(): DOMParser {
  if (_parser) {
    return _parser
  }
  return (_parser = getXMLParser())
}

export function parseXml(xml: string): Element {
  const doc = getDomParser().parseFromString(xml, "text/xml")
  if (!doc.documentElement) {
    throw new Error("Failed to parse XML: missing root element")
  }
  return doc.documentElement
}

export function isElement(node: Node | null): node is Element {
  return !!node && node.nodeType === node.ELEMENT_NODE
}

export function isTextNode(node: Node): node is Text {
  return node.nodeType === node.TEXT_NODE
}

/** Return direct child `Element` nodes matching optional `tagName` and `xmlns`. */
export function getChildElements(parent: Element, tagName?: string, xmlns?: string): Element[] {
  const results: Element[] = []
  for (const node of Array.from(parent.childNodes)) {
    if (!isElement(node)) continue
    if (tagName !== undefined && node.tagName !== tagName) continue
    if (xmlns !== undefined && node.getAttribute("xmlns") !== xmlns) continue
    results.push(node)
  }
  return results
}

/** Return the first direct child `Element` matching `tagName` and optional `xmlns`. */
export function findChildElement(parent: Element, tagName: string, xmlns?: string): Element | undefined {
  for (const node of Array.from(parent.childNodes)) {
    if (!isElement(node)) continue
    if (node.tagName !== tagName) continue
    if (xmlns !== undefined && node.getAttribute("xmlns") !== xmlns) continue
    return node
  }
  return undefined
}

/** Return the text content of the first direct child `Element` matching `tagName` and optional `xmlns`. */
export function getChildText(parent: Element, tagName: string, xmlns?: string): string | undefined {
  return findChildElement(parent, tagName, xmlns)?.textContent ?? undefined
}
