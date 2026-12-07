import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"
import { buildDelay, type DelayInfo, parseDelay } from "./delay.js"

// XEP-0297: Stanza Forwarding — https://xmpp.org/extensions/xep-0297.html

const STANZA_TAGS = new Set(["message", "iq", "presence"])

export interface ForwardedStanza {
  stanza: Element
  delay?: DelayInfo
}

export function buildForwarded(stanza: XmlElement, delay?: { stamp: Date | string; from?: string; reason?: string }): XmlElement {
  const children: XmlElement[] = []
  if (delay) {
    children.push(buildDelay(delay.stamp, delay.from, delay.reason))
  }
  children.push(stanza)
  return h("forwarded", { xmlns: Namespaces.FORWARD }, children)
}

export function parseForwarded(element: Element): ForwardedStanza | undefined {
  const forwardedEl =
    element.tagName === "forwarded" && element.getAttribute("xmlns") === Namespaces.FORWARD
      ? element
      : Array.from(element.getElementsByTagName("forwarded")).find((el) => el.getAttribute("xmlns") === Namespaces.FORWARD)

  if (!forwardedEl) {
    return undefined
  }

  const children = Array.from(forwardedEl.childNodes).filter(isElement)
  const stanza = children.find((child) => STANZA_TAGS.has(child.tagName))
  if (!stanza) {
    return undefined
  }

  const delay = parseDelay(forwardedEl)
  return {
    stanza,
    ...(delay ? { delay } : {}),
  }
}
