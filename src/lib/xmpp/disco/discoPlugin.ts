import { fromElement } from "../../xml/fromElement"
import type { XMPPPluginAPI } from "../XMPP.api"
import { detectErrors } from "../xmpp.errors"
import { type Capabilities, toVerHash } from "./caps/capabilities"
import { capabilitiesCache } from "./caps/capabilitiesCache"
import { discoInfoQueryStanza, discoItemsQueryStanza } from "./discoElements"
import { fromDiscoResult } from "./discoResult"

export class DiscoPlugin {
  constructor(private xmpp: XMPPPluginAPI) {}

  async sendDiscoInfoQuery(to: string, node?: string): Promise<Capabilities> {
    let ver: string | undefined
    if (node?.includes("#")) {
      ver = node.slice(node.lastIndexOf("#") + 1)
      if (!ver) {
        throw new Error("node has no ver")
      }
      const cachedCapabilities = capabilitiesCache.get(ver)
      if (cachedCapabilities) {
        return cachedCapabilities
      }
    }
    const discoResult = await this.xmpp.sendIq("get", { to }, discoInfoQueryStanza(node))
    detectErrors(discoResult)
    const capabilities = fromDiscoResult(discoResult)
    if (ver) {
      // XEP-0115 §5.4: only cache capabilities if the computed verification string matches 'ver'
      if ((await toVerHash(capabilities)) === ver) {
        capabilitiesCache.set(ver, capabilities)
      }
    }

    return capabilities
  }

  async sendDiscoItemQuery(to: string, node?: string): Promise<{ jid: string; node: string; name: string }[]> {
    const result = await this.xmpp.sendIq("get", { to }, discoItemsQueryStanza(node))
    detectErrors(result)
    return Array.from(result.getElementsByTagName("item")).map((t) => fromElement<{ jid: string; node: string; name: string }>(t, false))
  }
}
