import { createElement } from "../../xml/createElement"
import { fromElement } from "../../xml/fromElement"
import { isElement } from "../../xml/parseXml"
import { Namespaces } from "./../namespaces"
import { queryStanzaPart } from "./../stanza"
import type { XMPPPluginAPI } from "./../XMPP.api"
import { detectErrors } from "../xmpp.errors"
import { rosterSet } from "./rosterStanzas"

export interface RosterItem {
  jid: string
  subscription: "none" | "to" | "from" | "both"
  name: string
}

const rosterReducer = (state: RosterItem[], item: RosterItem | (Omit<RosterItem, "subscription"> & { subscription: "remove" })) => {
  switch (item.subscription) {
    case "remove":
      return state.filter((x) => x.jid != item.jid)
    default:
      return [...state.filter((x) => x.jid != item.jid), item]
  }
}

export class Roster {
  state: RosterItem[] = []

  constructor(private xmpp: XMPPPluginAPI) {}
  async getRoster(): Promise<RosterItem[]> {
    const rosterResult = await this.xmpp.sendIq("get", {}, queryStanzaPart({ xmlns: Namespaces.ROSTER }))
    const rosterResultObj = Array.from(rosterResult.getElementsByTagName("query").item(0)?.childNodes ?? [])
      .filter(isElement)
      .map((x) => {
        const { subscription, jid, name } = fromElement<RosterItem>(x)
        return { subscription, jid, name }
      })
    this.state = rosterResultObj
    return rosterResultObj
  }

  /**
   * 
   * @param jid 
   There are several reasons why a client might update a roster item:
   1.  Adding a group
   2.  Deleting a group
   3.  Changing the handle
   4.  Deleting the handle

   * @param subscription 
   */
  async sendRosterSet(jid: string, name?: string, subscription?: "remove"): Promise<void> {
    const rosterSetResult = await this.xmpp.sendIq("set", {}, rosterSet(jid, name, subscription))
    detectErrors(rosterSetResult)
  }

  authorizeSubscription(jid: string, message?: string) {
    this.xmpp.sendPresence({ to: jid, type: "subscribed" }, (message && createElement("status", {}, message)) || undefined)
  }

  unauthorizeSubscription(jid: string, message?: string) {
    this.xmpp.sendPresence({ to: jid, type: "unsubscribed" }, (message && createElement("status", {}, message)) || undefined)
  }

  onRosterPush(callback: (item: RosterItem, roster: RosterItem[]) => void) {
    return this.xmpp.registerIqHandler({ type: "set", childTagName: "query", xmlns: Namespaces.ROSTER }, (_iq, query) => {
      if (isElement(query.firstChild)) {
        const { subscription, jid, name } = fromElement<RosterItem>(query.firstChild)
        const rosterItem = { subscription, jid, name }
        if (["none", "to", "from", "both", "remove"].includes(subscription)) {
          this.state = rosterReducer(this.state, rosterItem)
          callback(rosterItem, this.state.slice())
        }
      }
    })
  }
}
