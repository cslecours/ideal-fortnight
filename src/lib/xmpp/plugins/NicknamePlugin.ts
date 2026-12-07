import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { PubSubPlugin } from "./PubSubPlugin.js"

// XEP-0172: User Nickname — https://xmpp.org/extensions/xep-0172.html

export interface NicknameEvent {
  jid: string
  /** Published nickname, or `null` when cleared/retracted. */
  nick: string | null
}

export interface NicknamePluginOptions {
  /** Optional DiscoPlugin to advertise `http://jabber.org/protocol/nick+notify` (falls back to PubSubPlugin's disco). */
  disco?: DiscoPlugin
  /** Invoked whenever a user nickname PEP notification is received. */
  onNickname?: (event: NicknameEvent) => void
}

const DEFAULT_NICK_ITEM_ID = "current"

/** Build a XEP-0172 `<nick xmlns="http://jabber.org/protocol/nick">...</nick>` element. */
export function nickElement(nick: string): XmlElement {
  return h("nick", { xmlns: Namespaces.NICK }, nick)
}

/**
 * Parse a XEP-0172 `<nick xmlns="http://jabber.org/protocol/nick"/>` element.
 * Accepts either the `<nick>` element itself (e.g. a PEP item payload) or a parent stanza
 * (`<presence>`, `<message>`) containing a direct `<nick>` child.
 */
export function parseNick(element: Element): string | undefined {
  if (element.tagName === "nick") {
    const xmlns = element.getAttribute("xmlns")
    if (xmlns && xmlns !== Namespaces.NICK) {
      return undefined
    }
    const text = element.textContent?.trim()
    return text ? text : undefined
  }

  for (const child of Array.from(element.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "nick" && child.getAttribute("xmlns") === Namespaces.NICK) {
      const text = child.textContent?.trim()
      if (text) {
        return text
      }
    }
  }
  return undefined
}

export class NicknamePlugin extends BaseXMPPPlugin {
  private nicknames = new Map<string, string>()
  private listeners = new ListenerSet<[event: NicknameEvent]>()

  constructor(
    private pubsub: PubSubPlugin,
    options: NicknamePluginOptions = {}
  ) {
    super()
    if (options.onNickname) {
      this.listeners.add(options.onNickname)
    }

    this.registerDiscoFeature(options.disco ?? this.pubsub.disco, `${Namespaces.NICK}+notify`)

    this.addCleanup(
      this.pubsub.onEvent(Namespaces.NICK, (event) => {
        const jid = event.from ? getBareJidFromJid(event.from) : this.pubsub.getOwnBareJid()
        if (!jid) {
          return
        }

        if (event.type === "retract" || event.type === "purge" || event.type === "delete") {
          this.nicknames.delete(jid)
          this.listeners.emit({ jid, nick: null })
          return
        }

        if (event.type === "items" && event.items && event.items.length > 0) {
          const item = event.items[0]
          const nick = item.payload ? parseNick(item.payload) : undefined
          if (nick) {
            this.nicknames.set(jid, nick)
            this.listeners.emit({ jid, nick })
          } else {
            this.nicknames.delete(jid)
            this.listeners.emit({ jid, nick: null })
          }
        }
      })
    )
  }

  /** Return the last-known cached nickname for a bare JID. */
  getCachedNickname(jid: string): string | undefined {
    return this.nicknames.get(getBareJidFromJid(jid))
  }

  /** Fetch the published PEP nickname for `jid` (omit `jid` for own nickname). */
  async getNickname(jid?: string): Promise<string | undefined> {
    const target = jid ? getBareJidFromJid(jid) : undefined
    const items = await this.pubsub.getItems(Namespaces.NICK, { to: target })
    const nick = items[0]?.payload ? parseNick(items[0].payload) : undefined
    const cacheJid = target ?? this.pubsub.getOwnBareJid()
    if (cacheJid) {
      if (nick) {
        this.nicknames.set(cacheJid, nick)
      } else {
        this.nicknames.delete(cacheJid)
      }
    }
    return nick
  }

  /** Publish the user's own nickname to PEP node `http://jabber.org/protocol/nick`. */
  async setNickname(nick: string, itemId = DEFAULT_NICK_ITEM_ID): Promise<void> {
    await this.pubsub.publish(Namespaces.NICK, itemId, nickElement(nick))
    const ownBare = this.pubsub.getOwnBareJid()
    if (ownBare) {
      this.nicknames.set(ownBare, nick)
    }
  }

  /** Clear/retract the user's published PEP nickname. */
  async clearNickname(itemId = DEFAULT_NICK_ITEM_ID): Promise<void> {
    await this.pubsub.retractItem(Namespaces.NICK, itemId, true)
    const ownBare = this.pubsub.getOwnBareJid()
    if (ownBare) {
      this.nicknames.delete(ownBare)
    }
  }

  onNickname(callback: (event: NicknameEvent) => void): () => void {
    return this.listeners.add(callback)
  }

  protected override onDispose(): void {
    this.listeners.clear()
    this.nicknames.clear()
  }
}
