import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0203: Delayed Delivery — https://xmpp.org/extensions/xep-0203.html

export interface DelayInfo {
  stamp: Date
  rawStamp: string
  from?: string
  reason?: string
}

export function buildDelay(stamp: Date | string, from?: string, reason?: string): XmlElement {
  const isoStamp = stamp instanceof Date ? stamp.toISOString() : stamp
  return h("delay", { xmlns: Namespaces.DELAY_URN, stamp: isoStamp, from }, reason)
}

function parseLegacyStamp(raw: string): Date {
  // Legacy XEP-0091 format: YYYYMMDDThh:mm:ss (UTC)
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2}:\d{2}:\d{2})$/.exec(raw)
  if (match) {
    return new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}Z`)
  }
  return new Date(raw)
}

export function parseDelay(element: Element): DelayInfo | undefined {
  let delayEl: Element | undefined
  let isLegacy = false

  if (element.tagName === "delay" && element.getAttribute("xmlns") === Namespaces.DELAY_URN) {
    delayEl = element
  } else if (element.tagName === "x" && element.getAttribute("xmlns") === Namespaces.DELAY) {
    delayEl = element
    isLegacy = true
  } else {
    const directChildren = Array.from(element.childNodes).filter(isElement)
    delayEl = directChildren.find((c) => c.tagName === "delay" && c.getAttribute("xmlns") === Namespaces.DELAY_URN)
    if (!delayEl) {
      delayEl = directChildren.find((c) => c.tagName === "x" && c.getAttribute("xmlns") === Namespaces.DELAY)
      isLegacy = !!delayEl
    }
  }

  if (!delayEl) {
    return undefined
  }

  const rawStamp = delayEl.getAttribute("stamp")
  if (!rawStamp) {
    return undefined
  }

  const stamp = isLegacy ? parseLegacyStamp(rawStamp) : new Date(rawStamp)
  if (Number.isNaN(stamp.getTime())) {
    return undefined
  }

  const from = delayEl.getAttribute("from") ?? undefined
  const reason = delayEl.textContent?.trim() || undefined

  return {
    stamp,
    rawStamp,
    ...(from ? { from } : {}),
    ...(reason ? { reason } : {}),
  }
}
