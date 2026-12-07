import { createElement as h } from "../../xml/createElement.js"
import { findChildElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { stanzaIdElement } from "../extensions/stanzaIds.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { PubSubFormValues, PubSubItem, PubSubPlugin } from "./PubSubPlugin.js"

// XEP-0490: Message Displayed Synchronization — https://xmpp.org/extensions/xep-0490.html

export interface MdsDisplayedEntry {
  /** Bare JID of the conversation partner (1:1 chat) or MUC room. */
  chatJid: string
  /** XEP-0359 `<stanza-id/>` ID of the most recently displayed message. */
  stanzaId: string
  /** Archive entity JID (`by` attribute of `<stanza-id/>`: own bare JID for 1:1 chats, or room JID for MUCs). */
  by: string
}

export interface MdsChangeEvent {
  updated: MdsDisplayedEntry[]
  removed: string[]
  entries: MdsDisplayedEntry[]
}

export interface MessageDisplayedSyncPluginOptions {
  /** Optional DiscoPlugin to advertise `urn:xmpp:mds:displayed:0+notify` (falls back to PubSubPlugin's disco). */
  disco?: DiscoPlugin
  /** Invoked whenever displayed state changes via PEP notifications. */
  onDisplayedChange?: (event: MdsChangeEvent) => void
}

export const MDS_PUBLISH_OPTIONS: PubSubFormValues = {
  "pubsub#access_model": "whitelist",
  "pubsub#persist_items": true,
  "pubsub#max_items": "max",
}

/** Build a XEP-0490 `<displayed xmlns="urn:xmpp:mds:displayed:0"><stanza-id .../></displayed>` payload. */
export function buildMdsDisplayedElement(stanzaId: string, by: string): XmlElement {
  return h("displayed", { xmlns: Namespaces.MDS_DISPLAYED }, stanzaIdElement(stanzaId, by))
}

/** Parse a XEP-0490 PEP item from `urn:xmpp:mds:displayed:0`. */
export function parseMdsDisplayedItem(item: PubSubItem): MdsDisplayedEntry | undefined {
  const chatJid = item.id
  const displayed = item.payload
  if (!chatJid || !displayed || displayed.tagName !== "displayed") {
    return undefined
  }
  const xmlns = displayed.getAttribute("xmlns")
  if (xmlns && xmlns !== Namespaces.MDS_DISPLAYED) {
    return undefined
  }

  const stanzaIdEl = findChildElement(displayed, "stanza-id", Namespaces.SID)
  if (!stanzaIdEl) {
    return undefined
  }
  const stanzaId = stanzaIdEl.getAttribute("id")
  const by = stanzaIdEl.getAttribute("by")
  if (!stanzaId || !by) {
    return undefined
  }

  return {
    chatJid: getBareJidFromJid(chatJid),
    stanzaId,
    by,
  }
}

export class MessageDisplayedSyncPlugin extends BaseXMPPPlugin {
  private displayed = new Map<string, MdsDisplayedEntry>()
  private listeners = new ListenerSet<[event: MdsChangeEvent]>()

  constructor(
    private pubsub: PubSubPlugin,
    options: MessageDisplayedSyncPluginOptions = {}
  ) {
    super()
    if (options.onDisplayedChange) {
      this.listeners.add(options.onDisplayedChange)
    }

    this.registerDiscoFeature(options.disco ?? this.pubsub.disco, `${Namespaces.MDS_DISPLAYED}+notify`)

    this.addCleanup(
      this.pubsub.onEvent(Namespaces.MDS_DISPLAYED, (event) => {
        // XEP-0490: only accept MDS PEP notifications from our own bare JID (or omitted from)
        const ownBare = this.pubsub.getOwnBareJid()
        if (event.from && ownBare && getBareJidFromJid(event.from) !== ownBare) {
          return
        }

        const updated: MdsDisplayedEntry[] = []
        const removed: string[] = []

        if (event.type === "items" && event.items) {
          for (const item of event.items) {
            const parsed = parseMdsDisplayedItem(item)
            if (parsed) {
              this.displayed.set(parsed.chatJid, parsed)
              updated.push(parsed)
            }
          }
        } else if (event.type === "retract" && event.retractedIds) {
          for (const rawId of event.retractedIds) {
            const chatJid = getBareJidFromJid(rawId)
            this.displayed.delete(chatJid)
            removed.push(chatJid)
          }
        } else if (event.type === "purge" || event.type === "delete") {
          for (const chatJid of this.displayed.keys()) {
            removed.push(chatJid)
          }
          this.displayed.clear()
        }

        if (updated.length > 0 || removed.length > 0) {
          this.listeners.emit({
            updated,
            removed,
            entries: this.getAllCachedDisplayed(),
          })
        }
      })
    )
  }

  /** Return the cached last-displayed entry for `chatJid`. */
  getCachedDisplayed(chatJid: string): MdsDisplayedEntry | undefined {
    return this.displayed.get(getBareJidFromJid(chatJid))
  }

  /** Return all cached last-displayed entries. */
  getAllCachedDisplayed(): MdsDisplayedEntry[] {
    return Array.from(this.displayed.values())
  }

  /** Fetch all last-displayed entries from PEP node `urn:xmpp:mds:displayed:0`. */
  async fetchDisplayed(): Promise<MdsDisplayedEntry[]> {
    const items = await this.pubsub.getItems(Namespaces.MDS_DISPLAYED)
    this.displayed.clear()
    for (const item of items) {
      const parsed = parseMdsDisplayedItem(item)
      if (parsed) {
        this.displayed.set(parsed.chatJid, parsed)
      }
    }
    return this.getAllCachedDisplayed()
  }

  /**
   * Publish the most recently displayed `stanzaId` for `chatJid` to PEP node `urn:xmpp:mds:displayed:0`.
   * For 1:1 chats, `by` defaults to the user's own bare JID; for MUC rooms, pass the bare room JID as `by`.
   */
  async markDisplayed(chatJid: string, stanzaId: string, by?: string): Promise<MdsDisplayedEntry> {
    const bareChatJid = getBareJidFromJid(chatJid)
    const resolvedBy = by ? getBareJidFromJid(by) : this.pubsub.getOwnBareJid()
    if (!resolvedBy) {
      throw new Error("Cannot determine stanza-id 'by' JID: pass `by` explicitly or connect first")
    }

    await this.pubsub.publish(Namespaces.MDS_DISPLAYED, bareChatJid, buildMdsDisplayedElement(stanzaId, resolvedBy), MDS_PUBLISH_OPTIONS)

    const entry: MdsDisplayedEntry = {
      chatJid: bareChatJid,
      stanzaId,
      by: resolvedBy,
    }
    this.displayed.set(bareChatJid, entry)
    return entry
  }

  /** Remove the stored displayed state for `chatJid` by retracting its PEP item. */
  async clearDisplayed(chatJid: string): Promise<void> {
    const bareChatJid = getBareJidFromJid(chatJid)
    await this.pubsub.retractItem(Namespaces.MDS_DISPLAYED, bareChatJid, true)
    this.displayed.delete(bareChatJid)
  }

  onDisplayedChange(callback: (event: MdsChangeEvent) => void): () => void {
    return this.listeners.add(callback)
  }

  protected override onDispose(): void {
    this.listeners.clear()
    this.displayed.clear()
  }
}
