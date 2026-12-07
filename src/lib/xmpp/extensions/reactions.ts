import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0444: Message Reactions — https://xmpp.org/extensions/xep-0444.html

export interface MessageReactions {
  id: string
  reactions: string[]
  from?: string
}

/**
 * Build a XEP-0444 `<reactions xmlns="urn:xmpp:reactions:0" id="...">` element.
 * Passing an empty array clears all reactions from the sender (XEP-0444 §3.2).
 */
export function reactionsElement(messageId: string, emojis: string[]): XmlElement {
  const children = emojis.map((emoji) => h("reaction", {}, emoji))
  return h("reactions", { xmlns: Namespaces.REACTIONS, id: messageId }, children.length > 0 ? children : undefined)
}

/** Parse XEP-0444 `<reactions>` from a `<message>` stanza. */
export function parseReactions(message: Element): MessageReactions | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const reactionsEl = Array.from(message.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "reactions" && n.getAttribute("xmlns") === Namespaces.REACTIONS
  )
  const id = reactionsEl?.getAttribute("id")
  if (!reactionsEl || !id) {
    return undefined
  }

  const reactions: string[] = []
  for (const child of Array.from(reactionsEl.childNodes)) {
    if (isElement(child) && child.tagName === "reaction") {
      const value = child.textContent ?? ""
      if (value.length > 0) {
        reactions.push(value)
      }
    }
  }

  const from = message.getAttribute("from") ?? undefined
  return {
    id,
    reactions,
    ...(from !== undefined ? { from } : {}),
  }
}
