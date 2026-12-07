import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0461: Message Replies — https://xmpp.org/extensions/xep-0461.html
// XEP-0428: Fallback Indication — https://xmpp.org/extensions/xep-0428.html

export interface MessageReply {
  id: string
  to?: string
}

export interface FallbackRange {
  start?: number
  end?: number
}

export interface FallbackIndication {
  forNamespace: string
  body?: FallbackRange
  subject?: FallbackRange
}

/** Build a XEP-0461 `<reply xmlns="urn:xmpp:reply:0" to="..." id="..."/>` element. */
export function replyElement(id: string, to?: string): XmlElement {
  return h("reply", {
    xmlns: Namespaces.REPLY,
    ...(to !== undefined ? { to } : {}),
    id,
  })
}

/** Build a XEP-0428 `<fallback xmlns="urn:xmpp:fallback:0" for="...">` element. */
export function fallbackElement(forNamespace: string, ranges?: { body?: FallbackRange; subject?: FallbackRange }): XmlElement {
  const children: XmlElement[] = []
  if (ranges?.body) {
    children.push(
      h("body", {
        ...(ranges.body.start !== undefined ? { start: String(ranges.body.start) } : {}),
        ...(ranges.body.end !== undefined ? { end: String(ranges.body.end) } : {}),
      })
    )
  }
  if (ranges?.subject) {
    children.push(
      h("subject", {
        ...(ranges.subject.start !== undefined ? { start: String(ranges.subject.start) } : {}),
        ...(ranges.subject.end !== undefined ? { end: String(ranges.subject.end) } : {}),
      })
    )
  }
  return h("fallback", { xmlns: Namespaces.FALLBACK, for: forNamespace }, children.length > 0 ? children : undefined)
}

/** Parse a XEP-0461 `<reply>` from a `<message>` stanza. */
export function parseReply(message: Element): MessageReply | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const replyEl = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "reply" && n.getAttribute("xmlns") === Namespaces.REPLY
  )
  const id = replyEl?.getAttribute("id")
  if (!replyEl || !id) {
    return undefined
  }
  const to = replyEl.getAttribute("to") ?? undefined
  return {
    id,
    ...(to !== undefined ? { to } : {}),
  }
}

function parseRange(el: Element): FallbackRange {
  const startAttr = el.getAttribute("start")
  const endAttr = el.getAttribute("end")
  const start = startAttr !== null ? Number.parseInt(startAttr, 10) : Number.NaN
  const end = endAttr !== null ? Number.parseInt(endAttr, 10) : Number.NaN
  return {
    ...(!Number.isNaN(start) ? { start } : {}),
    ...(!Number.isNaN(end) ? { end } : {}),
  }
}

/** Parse all XEP-0428 `<fallback>` elements from a `<message>` stanza. */
export function parseFallbacks(message: Element): FallbackIndication[] {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return []
  }
  const results: FallbackIndication[] = []
  for (const child of Array.from(message.childNodes)) {
    if (!isElement(child) || child.tagName !== "fallback" || child.getAttribute("xmlns") !== Namespaces.FALLBACK) {
      continue
    }
    const forNamespace = child.getAttribute("for")
    if (!forNamespace) {
      continue
    }
    let body: FallbackRange | undefined
    let subject: FallbackRange | undefined
    for (const sub of Array.from(child.childNodes)) {
      if (!isElement(sub)) continue
      if (sub.tagName === "body") {
        body = parseRange(sub)
      } else if (sub.tagName === "subject") {
        subject = parseRange(sub)
      }
    }
    results.push({
      forNamespace,
      ...(body !== undefined ? { body } : {}),
      ...(subject !== undefined ? { subject } : {}),
    })
  }
  return results
}

/**
 * Strip XEP-0428 fallback text ranges from a message body using Unicode code-point indices
 * (per XEP-0428 §3). When `forNamespace` is specified, only matching fallbacks are stripped.
 */
export function stripFallbackBody(body: string, fallbacks: FallbackIndication[], forNamespace?: string): string {
  const matching = fallbacks.filter((f) => !forNamespace || f.forNamespace === forNamespace)
  if (matching.length === 0) {
    return body
  }

  const codePoints = Array.from(body)
  const ranges: Array<{ start: number; end: number }> = []

  for (const fb of matching) {
    if (!fb.body) {
      // XEP-0428 §3: a <fallback> with no <body> child applies to the entire body
      return ""
    }
    if (fb.body.start === undefined && fb.body.end === undefined) {
      return ""
    }
    const start = Math.max(0, fb.body.start ?? 0)
    const end = Math.min(codePoints.length, fb.body.end ?? codePoints.length)
    if (start < end) {
      ranges.push({ start, end })
    }
  }

  // Sort descending so splicing doesn't shift earlier indices
  ranges.sort((a, b) => b.start - a.start)
  for (const { start, end } of ranges) {
    codePoints.splice(start, end - start)
  }
  return codePoints.join("")
}
