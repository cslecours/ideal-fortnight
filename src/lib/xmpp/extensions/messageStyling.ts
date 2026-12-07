import { createElement as h } from "../../xml/createElement.js"
import { findChildElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0393: Message Styling — https://xmpp.org/extensions/xep-0393.html

export type StylingSpan =
  | { type: "text"; text: string }
  | { type: "strong"; children: StylingSpan[] }
  | { type: "emphasis"; children: StylingSpan[] }
  | { type: "strike"; children: StylingSpan[] }
  | { type: "pre"; text: string }

export type StylingBlock =
  | { type: "paragraph"; spans: StylingSpan[] }
  | { type: "quote"; blocks: StylingBlock[] }
  | { type: "preformatted"; info?: string; text: string }

const DIRECTIVE_MAP: Record<string, "strong" | "emphasis" | "strike" | "pre"> = {
  "*": "strong",
  _: "emphasis",
  "~": "strike",
  "`": "pre",
}

const VALID_OPEN_PREV = /^[\s*_~`]$/
const VALID_CLOSE_NEXT = /^[\s*_~`.,!?;:)\]}"'—–-]$/

/** Build a XEP-0393 §5 `<unstyled xmlns="urn:xmpp:styling:0"/>` hint to opt out of message styling. */
export function unstyledElement(): XmlElement {
  return h("unstyled", { xmlns: Namespaces.STYLING })
}

/** Returns true if a `<message>` carries `<unstyled xmlns="urn:xmpp:styling:0"/>`. */
export function isUnstyledMessage(message: Element): boolean {
  return Boolean(findChildElement(message, "unstyled", Namespaces.STYLING))
}

function appendText(spans: StylingSpan[], text: string): void {
  if (!text) return
  const prev = spans[spans.length - 1]
  if (prev?.type === "text") {
    prev.text += text
  } else {
    spans.push({ type: "text", text })
  }
}

/**
 * Parse a single line (or inline fragment) using XEP-0393 §4.2 inline styling rules
 * (`*strong*`, `_emphasis_`, `~strike~`, and `` `preformatted` ``).
 */
export function parseInlineStyling(text: string): StylingSpan[] {
  const spans: StylingSpan[] = []
  let i = 0

  while (i < text.length) {
    const ch = text[i]
    const spanType = DIRECTIVE_MAP[ch]

    if (spanType) {
      const prevChar = i > 0 ? text[i - 1] : undefined
      const nextChar = i + 1 < text.length ? text[i + 1] : undefined
      const validStart =
        (prevChar === undefined || VALID_OPEN_PREV.test(prevChar)) && nextChar !== undefined && !/\s/.test(nextChar) && nextChar !== ch

      if (validStart) {
        // Find matching closing directive on the same line
        let closeIdx = -1
        for (let j = i + 2; j < text.length; j++) {
          if (text[j] === "\n") break
          if (text[j] !== ch) continue
          const beforeClose = text[j - 1]
          const afterClose = j + 1 < text.length ? text[j + 1] : undefined
          if (!/\s/.test(beforeClose) && (afterClose === undefined || VALID_CLOSE_NEXT.test(afterClose))) {
            closeIdx = j
            break
          }
        }

        if (closeIdx !== -1) {
          const inner = text.slice(i + 1, closeIdx)
          if (spanType === "pre") {
            spans.push({ type: "pre", text: inner })
          } else {
            spans.push({ type: spanType, children: parseInlineStyling(inner) })
          }
          i = closeIdx + 1
          continue
        }
      }
    }

    appendText(spans, ch)
    i++
  }

  return spans
}

/**
 * Parse a full XEP-0393 message body into structured blocks:
 * - Preformatted blocks (fenced with ```` ``` ````)
 * - Block quotations (lines prefixed with `>`)
 * - Paragraphs with parsed inline spans
 */
export function parseMessageStyling(text: string): StylingBlock[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  const blocks: StylingBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // XEP-0393 §4.1.2: Preformatted text block (starts with ```)
    if (line.startsWith("```")) {
      let endIdx = -1
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === "```") {
          endIdx = j
          break
        }
      }
      if (endIdx !== -1) {
        const info = line.slice(3).trim()
        const body = lines.slice(i + 1, endIdx).join("\n")
        blocks.push({
          type: "preformatted",
          ...(info ? { info } : {}),
          text: body,
        })
        i = endIdx + 1
        continue
      }
    }

    // XEP-0393 §4.1.1: Block quotation (consecutive lines starting with '>')
    if (line.startsWith(">")) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].startsWith(">")) {
        const stripped = lines[i].slice(1)
        quoteLines.push(stripped.startsWith(" ") ? stripped.slice(1) : stripped)
        i++
      }
      blocks.push({
        type: "quote",
        blocks: parseMessageStyling(quoteLines.join("\n")),
      })
      continue
    }

    // Paragraph: collect lines until a blank line, quote, or valid preformatted block
    const paraLines: string[] = []
    while (i < lines.length) {
      const current = lines[i]
      if (current.startsWith(">")) break
      if (current.startsWith("```")) {
        const hasClosingFence = lines.slice(i + 1).some((l) => l.trim() === "```")
        if (hasClosingFence) break
      }
      paraLines.push(current)
      i++
      if (current === "") break
    }

    const joined = paraLines.join("\n")
    blocks.push({
      type: "paragraph",
      spans: parseInlineStyling(joined),
    })
  }

  return blocks
}

function stripSpans(spans: StylingSpan[]): string {
  return spans.map((s) => (s.type === "text" || s.type === "pre" ? s.text : stripSpans(s.children))).join("")
}

function stripBlocks(blocks: StylingBlock[]): string {
  return blocks
    .map((b) => {
      if (b.type === "preformatted") return b.text
      if (b.type === "quote") return stripBlocks(b.blocks)
      return stripSpans(b.spans)
    })
    .join("\n")
}

/** Strip XEP-0393 styling directives and return plain unstyled text. */
export function stripMessageStyling(text: string): string {
  return stripBlocks(parseMessageStyling(text))
}
