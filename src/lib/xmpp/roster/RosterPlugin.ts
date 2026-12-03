import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import { hasFeature } from "../stream/featureDetection"
import type { XMPPPluginAPI } from "../XMPP.api"
import { detectErrors, StanzaError } from "../xmpp.errors"
import { rosterGet, rosterSet } from "./rosterStanzas"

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
  const groups = Array.from(element.childNodes)
    .filter((n): n is Element => isElement(n) && n.tagName === "group")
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

export class Roster {
  state: RosterItem[] = []
  version?: string

  constructor(
    private xmpp: XMPPPluginAPI,
    initialCache?: RosterCacheSnapshot
  ) {
    if (initialCache) {
      this.state = initialCache.items.map((item) => ({ ...item, groups: [...item.groups] }))
      this.version = initialCache.version
    }
  }

  supportsVersioning(): boolean {
    return hasFeature(this.xmpp.context.features, "ver", Namespaces.ROSTER_VER) !== null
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
    detectErrors(rosterResult)

    const queryEl = Array.from(rosterResult.childNodes).find(
      (n): n is Element => isElement(n) && n.tagName === "query" && n.getAttribute("xmlns") === Namespaces.ROSTER
    )

    // RFC 6121 §2.6.3: empty <iq type="result"/> means cached roster is still current
    if (!queryEl) {
      return this.state.slice()
    }

    const returnedVer = queryEl.getAttribute("ver")
    if (returnedVer !== null) {
      this.version = returnedVer
    }

    const items: RosterItem[] = []
    for (const child of Array.from(queryEl.childNodes)) {
      if (!isElement(child) || child.tagName !== "item") continue
      const parsed = parseRosterItem(child)
      if (parsed && parsed.subscription !== "remove") {
        items.push({ ...parsed, subscription: parsed.subscription })
      }
    }

    this.state = items
    return items.slice()
  }

  async sendRosterSet(jid: string, name?: string, subscription?: "remove", groups?: string[]): Promise<void> {
    const rosterSetResult = await this.xmpp.sendIq("set", {}, rosterSet(jid, name, subscription, groups))
    detectErrors(rosterSetResult)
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

  onRosterPush(callback: (item: RosterPushItem, roster: RosterItem[], version?: string) => void) {
    return this.xmpp.registerIqHandler({ type: "set", childTagName: "query", xmlns: Namespaces.ROSTER }, (iq, query) => {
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

      const itemEl = Array.from(query.childNodes).find((n): n is Element => isElement(n) && n.tagName === "item")
      if (!itemEl) {
        return
      }

      const rosterItem = parseRosterItem(itemEl)
      if (!rosterItem) {
        return
      }

      this.state = rosterReducer(this.state, rosterItem)
      callback(rosterItem, this.state.slice(), this.version)
    })
  }
}
