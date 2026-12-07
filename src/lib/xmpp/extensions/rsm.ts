import { createElement as h } from "../../xml/createElement.js"
import { findChildElement, getChildText } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0059: Result Set Management — https://xmpp.org/extensions/xep-0059.html

export interface RsmRequest {
  max?: number
  /** Pass `true` or `""` to emit an empty `<before/>` (requesting the last page). */
  before?: string | true
  after?: string
  index?: number
}

export interface RsmSet {
  count?: number
  first?: string
  firstIndex?: number
  last?: string
}

export function buildRsmSet(request: RsmRequest): XmlElement {
  const children: XmlElement[] = []

  if (request.max !== undefined) {
    children.push(h("max", {}, `${request.max}`))
  }
  if (request.before !== undefined) {
    children.push(h("before", {}, request.before === true || request.before === "" ? undefined : request.before))
  }
  if (request.after !== undefined) {
    children.push(h("after", {}, request.after))
  }
  if (request.index !== undefined) {
    children.push(h("index", {}, `${request.index}`))
  }

  return h("set", { xmlns: Namespaces.RSM }, children.length > 0 ? children : undefined)
}

export function parseRsmSet(element: Element): RsmSet | undefined {
  const setElement =
    element.tagName === "set" && element.getAttribute("xmlns") === Namespaces.RSM
      ? element
      : (findChildElement(element, "set", Namespaces.RSM) ??
        Array.from(element.getElementsByTagName("set")).find((el) => el.getAttribute("xmlns") === Namespaces.RSM))

  if (!setElement) {
    return undefined
  }

  const countText = getChildText(setElement, "count")
  const parsedCount = countText !== undefined ? Number.parseInt(countText, 10) : Number.NaN

  const firstEl = findChildElement(setElement, "first")
  const firstIndexAttr = firstEl?.getAttribute("index")
  const parsedFirstIndex = firstIndexAttr != null ? Number.parseInt(firstIndexAttr, 10) : Number.NaN

  const lastEl = findChildElement(setElement, "last")

  return {
    count: Number.isNaN(parsedCount) ? undefined : parsedCount,
    first: firstEl?.textContent || undefined,
    ...(Number.isNaN(parsedFirstIndex) ? {} : { firstIndex: parsedFirstIndex }),
    last: lastEl?.textContent || undefined,
  }
}
