import { fromElement } from "../../xml/fromElement"
import { BaseXMPPPlugin } from "../BasePlugin"
import type { XMPPPluginAPI } from "../XMPP.api"
import { getRoomsSubscriptions, type MucSubSubscriptionType, subscribeToRoom, unsubscribeFromRoom } from "./queries"

export class MucSubPlugin extends BaseXMPPPlugin {
  public constructor(
    private xmpp: XMPPPluginAPI,
    private context: { mucDomain: string }
  ) {
    super()
  }

  async subscribeToMucSub(roomJid: string, nick?: string, nodes?: MucSubSubscriptionType[]) {
    return this.xmpp.sendIq("set", { to: roomJid }, subscribeToRoom(nick, nodes))
  }

  async unsubscribeFromMucSub(roomJid: string) {
    return this.xmpp.sendIq("set", { to: roomJid }, unsubscribeFromRoom())
  }

  async getSubscriptions() {
    return this.xmpp.sendIq("get", { to: this.context.mucDomain }, getRoomsSubscriptions())
  }

  async getRooms() {
    const result = await this.xmpp.sendIq("get", { to: this.context.mucDomain }, getRoomsSubscriptions())
    return fromElement(result)
  }
}
