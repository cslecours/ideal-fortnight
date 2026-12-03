import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import type { XMPPPluginAPI } from "../XMPP.api"
import { detectErrors, StanzaError } from "../xmpp.errors"

// XEP-0191: Blocking Command — https://xmpp.org/extensions/xep-0191.html

export type BlocklistChangeAction = "block" | "unblock" | "unblock-all"

export interface BlocklistChangeEvent {
  action: BlocklistChangeAction
  jids: string[]
  blocklist: string[]
}

export interface BlockingPluginOptions {
  /** Optional DiscoPlugin to check server support for urn:xmpp:blocking. */
  disco?: DiscoPlugin
  /** Invoked whenever the blocklist changes via server push. */
  onBlocklistChange?: (event: BlocklistChangeEvent) => void
}

export function blocklistQueryElement(): XmlElement {
  return createElement("blocklist", { xmlns: Namespaces.BLOCKING })
}

export function blockElement(jids: string[]): XmlElement {
  return createElement(
    "block",
    { xmlns: Namespaces.BLOCKING },
    jids.map((jid) => createElement("item", { jid }))
  )
}

export function unblockElement(jids?: string[]): XmlElement {
  const items = jids && jids.length > 0 ? jids.map((jid) => createElement("item", { jid })) : undefined
  return createElement("unblock", { xmlns: Namespaces.BLOCKING }, items)
}

function extractItemJids(container: Element): string[] {
  return Array.from(container.childNodes)
    .filter((n): n is Element => isElement(n) && n.tagName === "item")
    .map((item) => item.getAttribute("jid") ?? "")
    .filter((jid) => jid.length > 0)
}

export class BlockingPlugin {
  private blocklist = new Set<string>()
  private listeners = new Set<(event: BlocklistChangeEvent) => void>()
  private cleanups: Array<() => void> = []
  private readonly disco?: DiscoPlugin

  constructor(
    private xmpp: XMPPPluginAPI,
    options: BlockingPluginOptions = {}
  ) {
    this.disco = options.disco
    if (options.onBlocklistChange) {
      this.listeners.add(options.onBlocklistChange)
    }

    this.cleanups.push(
      this.xmpp.registerIqHandler({ type: "set", childTagName: "block", xmlns: Namespaces.BLOCKING }, (iq, child) => {
        this.validatePushSender(iq)
        const jids = extractItemJids(child)
        for (const jid of jids) {
          this.blocklist.add(jid)
        }
        this.emitChange("block", jids)
        return undefined
      })
    )

    this.cleanups.push(
      this.xmpp.registerIqHandler({ type: "set", childTagName: "unblock", xmlns: Namespaces.BLOCKING }, (iq, child) => {
        this.validatePushSender(iq)
        const jids = extractItemJids(child)
        if (jids.length === 0) {
          const previouslyBlocked = Array.from(this.blocklist)
          this.blocklist.clear()
          this.emitChange("unblock-all", previouslyBlocked)
        } else {
          for (const jid of jids) {
            this.blocklist.delete(jid)
          }
          this.emitChange("unblock", jids)
        }
        return undefined
      })
    )
  }

  private validatePushSender(iq: Element): void {
    const from = iq.getAttribute("from")
    if (!from) {
      return
    }
    const ownBare = this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined
    if (from !== ownBare) {
      throw new StanzaError("auth", "forbidden")
    }
  }

  private emitChange(action: BlocklistChangeAction, jids: string[]): void {
    const event: BlocklistChangeEvent = {
      action,
      jids,
      blocklist: Array.from(this.blocklist),
    }
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  async isSupported(): Promise<boolean> {
    if (!this.disco || !this.xmpp.context.domain) {
      return false
    }
    return await this.disco.hasFeature(this.xmpp.context.domain, Namespaces.BLOCKING)
  }

  /** Return the locally cached list of blocked JIDs. */
  getCachedBlocklist(): string[] {
    return Array.from(this.blocklist)
  }

  /** Check whether a JID is currently in the local blocklist cache. */
  isBlocked(jid: string): boolean {
    return this.blocklist.has(jid)
  }

  /** Fetch the full blocklist from the server (XEP-0191 §3.1). */
  async getBlocklist(): Promise<string[]> {
    const result = await this.xmpp.sendIq("get", {}, blocklistQueryElement())
    detectErrors(result)

    const listEl = Array.from(result.childNodes).find(
      (n): n is Element => isElement(n) && n.tagName === "blocklist" && n.getAttribute("xmlns") === Namespaces.BLOCKING
    )
    const jids = listEl ? extractItemJids(listEl) : []
    this.blocklist = new Set(jids)
    return Array.from(this.blocklist)
  }

  /** Block one or more JIDs (XEP-0191 §3.2). */
  async block(jids: string[]): Promise<void> {
    if (jids.length === 0) {
      return
    }
    const result = await this.xmpp.sendIq("set", {}, blockElement(jids))
    detectErrors(result)
    for (const jid of jids) {
      this.blocklist.add(jid)
    }
  }

  /** Unblock specific JIDs, or unblock all JIDs when `jids` is omitted or empty (XEP-0191 §3.3-3.4). */
  async unblock(jids?: string[]): Promise<void> {
    const result = await this.xmpp.sendIq("set", {}, unblockElement(jids))
    detectErrors(result)
    if (!jids || jids.length === 0) {
      this.blocklist.clear()
    } else {
      for (const jid of jids) {
        this.blocklist.delete(jid)
      }
    }
  }

  onBlocklistChange(callback: (event: BlocklistChangeEvent) => void): () => void {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.listeners.clear()
    this.blocklist.clear()
  }
}
