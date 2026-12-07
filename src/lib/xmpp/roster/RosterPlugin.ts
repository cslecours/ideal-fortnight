import { createElement } from "../../xml/createElement.js"
import { findChildElement, getChildElements } from "../../xml/parseXml.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import { hasFeature } from "../stream/featureDetection.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { StanzaError } from "../xmpp.errors.js"
import { rosterGet, rosterSet } from "./rosterStanzas.js"

// RFC 6121 §2 (Managing the Roster) & §3 (Managing Presence Subscriptions)

export type RosterSubscription = "none" | "to" | "from" | "both"

export interface RosterItem {
  jid: string
  subscription: RosterSubscription
  name?: string
  ask?: "subscribe"
  approved?: boolean
  groups: string[]
}

export type RosterPushItem = Omit<RosterItem, "subscription"> & { subscription: RosterSubscription | "remove" }

export interface RosterCacheSnapshot {
  items: RosterItem[]
  version?: string
}

export function parseRosterItem(element: Element): RosterPushItem | undefined {
  const jid = element.getAttribute("jid")
  if (!jid) {
    return undefined
  }
  const rawSub = element.getAttribute("subscription") ?? "none"
  const subscription = (["none", "to", "from", "both", "remove"].includes(rawSub) ? rawSub : "none") as RosterPushItem["subscription"]
  const name = element.getAttribute("name") ?? undefined
  const askAttr = element.getAttribute("ask")
  const ask = askAttr === "subscribe" ? ("subscribe" as const) : undefined
  const approved = element.getAttribute("approved") === "true" ? true : undefined
  const groups = getChildElements(element, "group")
    .map((g) => g.textContent ?? "")
    .filter((g) => g.length > 0)

  return {
    jid,
    subscription,
    ...(name !== undefined ? { name } : {}),
    ...(ask !== undefined ? { ask } : {}),
    ...(approved ? { approved } : {}),
    groups,
  }
}

const rosterReducer = (state: RosterItem[], item: RosterPushItem): RosterItem[] => {
  if (item.subscription === "remove") {
    return state.filter((x) => x.jid !== item.jid)
  }
  const normalized: RosterItem = { ...item, subscription: item.subscription }
  return [...state.filter((x) => x.jid !== item.jid), normalized]
}

export class RosterPlugin extends BaseXMPPPlugin {
  state: RosterItem[] = []
  version?: string
  private pushListeners = new ListenerSet<[item: RosterPushItem, roster: RosterItem[], version?: string]>()

  constructor(
    private xmpp: XMPPPluginAPI,
    initialCache?: RosterCacheSnapshot
  ) {
    super()
    if (initialCache) {
      this.state = initialCache.items.map((item) => ({ ...item, groups: [...item.groups] }))
      this.version = initialCache.version
    }

    this.addCleanup(
      this.xmpp.registerIqHandler({ type: "set", childTagName: "query", xmlns: Namespaces.ROSTER }, (iq, query) => {
        // RFC 6121 §2.1.6: reject roster pushes from unauthorized senders
        const from = iq.getAttribute("from")
        if (from) {
          const ownBare = this.xmpp.jid ? getBareJidFromJid(this.xmpp.jid) : undefined
          const domain = this.xmpp.context.domain
          if (from !== ownBare && from !== domain) {
            throw new StanzaError("auth", "forbidden")
          }
        }

        const pushedVer = query.getAttribute("ver")
        if (pushedVer !== null) {
          this.version = pushedVer
        }

        const itemEl = findChildElement(query, "item")
        if (!itemEl) {
          return
        }

        const rosterItem = parseRosterItem(itemEl)
        if (!rosterItem) {
          return
        }

        this.state = rosterReducer(this.state, rosterItem)
        this.pushListeners.emit(rosterItem, this.state.slice(), this.version)
      })
    )
  }

  supportsVersioning(): boolean {
    return hasFeature(this.xmpp.context.features, "ver", Namespaces.ROSTER_VER) !== null
  }

  /** Return true if the server advertised RFC 6121 §3.4 subscription pre-approval (`urn:xmpp:features:pre-approval`). */
  supportsPreApproval(): boolean {
    return hasFeature(this.xmpp.context.features, "sub", Namespaces.PRE_APPROVAL) !== null
  }

  getCacheSnapshot(): RosterCacheSnapshot {
    return {
      items: this.state.map((item) => ({ ...item, groups: [...item.groups] })),
      ...(this.version !== undefined ? { version: this.version } : {}),
    }
  }

  async getRoster(cachedVersion?: string): Promise<RosterItem[]> {
    const useVersioning = this.supportsVersioning()
    const verToSend = useVersioning ? (cachedVersion ?? this.version ?? "") : undefined

    const rosterResult = await this.xmpp.sendIq("get", {}, rosterGet(verToSend))

    const queryEl = findChildElement(rosterResult, "query", Namespaces.ROSTER)

    // RFC 6121 §2.6.3: empty <iq type="result"/> means cached roster is still current
    if (!queryEl) {
      return this.state.slice()
    }

    const returnedVer = queryEl.getAttribute("ver")
    if (returnedVer !== null) {
      this.version = returnedVer
    }

    const items: RosterItem[] = []
    for (const child of getChildElements(queryEl, "item")) {
      const parsed = parseRosterItem(child)
      if (parsed && parsed.subscription !== "remove") {
        items.push({ ...parsed, subscription: parsed.subscription })
      }
    }

    this.state = items
    return items.slice()
  }

  async sendRosterSet(jid: string, name?: string, subscription?: "remove", groups?: string[]): Promise<void> {
    await this.xmpp.sendIq("set", {}, rosterSet(jid, name, subscription, groups))
  }

  async addContact(jid: string, name?: string, groups?: string[]): Promise<void> {
    await this.sendRosterSet(jid, name, undefined, groups)
  }

  async removeContact(jid: string): Promise<void> {
    await this.sendRosterSet(jid, undefined, "remove")
  }

  requestSubscription(jid: string, status?: string) {
    this.xmpp.sendPresence({ to: jid, type: "subscribe" }, status ? createElement("status", {}, status) : undefined)
  }

  cancelSubscription(jid: string, status?: string) {
    this.xmpp.sendPresence({ to: jid, type: "unsubscribe" }, status ? createElement("status", {}, status) : undefined)
  }

  authorizeSubscription(jid: string, message?: string) {
    this.xmpp.sendPresence({ to: jid, type: "subscribed" }, message ? createElement("status", {}, message) : undefined)
  }

  unauthorizeSubscription(jid: string, message?: string) {
    this.xmpp.sendPresence({ to: jid, type: "unsubscribed" }, message ? createElement("status", {}, message) : undefined)
  }

  /**
   * RFC 6121 §3.4: Pre-approve a future presence subscription request from `jid`
   * by sending `<presence to="bareJid" type="subscribed"/>`.
   */
  preApproveSubscription(jid: string): void {
    this.xmpp.sendPresence({ to: getBareJidFromJid(jid), type: "subscribed" })
  }

  onRosterPush(callback: (item: RosterPushItem, roster: RosterItem[], version?: string) => void): () => void {
    return this.pushListeners.add(callback)
  }

  protected override onDispose(): void {
    this.pushListeners.clear()
  }
}

/** @deprecated Use `RosterPlugin`. */
export { RosterPlugin as Roster }
