import { fromElement } from "../../xml/fromElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { Namespaces } from "../namespaces"
import { capabilitiesStanzaPart } from "../stanza"
import type { XMPPPluginAPI } from "../XMPP.api"
import { detectErrors, StanzaError } from "../xmpp.errors"
import { buildCapabilities, type Capabilities, type CapabilityForm, type CapabilityIdentity, toVerHash } from "./caps/capabilities"
import { capabilitiesCache } from "./caps/capabilitiesCache"
import { type DiscoItem, discoInfoQueryStanza, discoInfoResultStanza, discoItemsQueryStanza, discoItemsResultStanza } from "./discoElements"
import { fromDiscoResult } from "./discoResult"

export interface PeerCapsInfo {
  node: string
  ver: string
  hash: string
}

export interface DiscoPluginOptions {
  /** XEP-0115 caps node URI identifying this client. */
  node?: string
  identities?: CapabilityIdentity[]
  features?: string[]
  forms?: CapabilityForm[]
  items?: DiscoItem[]
  /** Respond to incoming disco#info and disco#items IQ get queries (default: true). */
  enableResponder?: boolean
  /** Automatically attach XEP-0115 <c/> element to outgoing available presence (default: true). */
  attachCapsToPresence?: boolean
}

const DEFAULT_CAPS_NODE = "https://github.com/ideal-fortnight/xmpp"
const DEFAULT_IDENTITIES: CapabilityIdentity[] = [{ category: "client", type: "web", name: "ideal-fortnight" }]
const DEFAULT_FEATURES = [Namespaces.DISCO_INFO, Namespaces.DISCO_ITEMS, Namespaces.CAPS]

export class DiscoPlugin {
  private node: string
  private identities: CapabilityIdentity[]
  private features: Set<string>
  private forms: CapabilityForm[]
  private items: DiscoItem[]
  private cachedVer?: string
  private cachedCapsElement?: XmlElement
  private verPromise: Promise<string>
  private peerCaps = new Map<string, PeerCapsInfo>()
  private cleanups: Array<() => void> = []

  constructor(
    private xmpp: XMPPPluginAPI,
    options: DiscoPluginOptions = {}
  ) {
    this.node = options.node ?? DEFAULT_CAPS_NODE
    this.identities = options.identities ? [...options.identities] : [...DEFAULT_IDENTITIES]
    this.features = new Set([...DEFAULT_FEATURES, ...(options.features ?? [])])
    this.forms = options.forms ? [...options.forms] : []
    this.items = options.items ? [...options.items] : []

    this.verPromise = this.refreshCapsHash()

    if (options.enableResponder !== false) {
      this.cleanups.push(
        this.xmpp.registerIqHandler({ type: "get", childTagName: "query", xmlns: Namespaces.DISCO_INFO }, async (_iq, query) => {
          const requestedNode = query.getAttribute("node") ?? undefined
          const ownVer = await this.verPromise
          const expectedCapsNode = `${this.node}#${ownVer}`
          if (requestedNode && requestedNode !== expectedCapsNode) {
            throw new StanzaError("cancel", "item-not-found")
          }
          return discoInfoResultStanza(this.getOwnCapabilities(), requestedNode)
        })
      )

      this.cleanups.push(
        this.xmpp.registerIqHandler({ type: "get", childTagName: "query", xmlns: Namespaces.DISCO_ITEMS }, (_iq, query) => {
          const requestedNode = query.getAttribute("node") ?? undefined
          if (requestedNode) {
            throw new StanzaError("cancel", "item-not-found")
          }
          return discoItemsResultStanza(this.items)
        })
      )
    }

    if (options.attachCapsToPresence !== false) {
      this.cleanups.push(this.xmpp.registerPresenceExtension(() => this.cachedCapsElement))
    }

    // Track incoming XEP-0115 <c/> elements on presence stanzas
    this.cleanups.push(
      this.xmpp.on({ tagName: "presence", xmlns: Namespaces.CLIENT }, (presence) => {
        const from = presence.getAttribute("from")
        if (!from) return
        if (presence.getAttribute("type") === "unavailable") {
          this.peerCaps.delete(from)
          return
        }
        const cElement = Array.from(presence.childNodes).find(
          (n): n is Element => isElement(n) && n.tagName === "c" && n.getAttribute("xmlns") === Namespaces.CAPS
        )
        if (!cElement) return
        const node = cElement.getAttribute("node")
        const ver = cElement.getAttribute("ver")
        const hash = cElement.getAttribute("hash")
        if (node && ver && hash) {
          this.peerCaps.set(from, { node, ver, hash })
        }
      })
    )
  }

  private refreshCapsHash(): Promise<string> {
    const promise = toVerHash(this.getOwnCapabilities()).then((ver) => {
      this.cachedVer = ver
      this.cachedCapsElement = capabilitiesStanzaPart({ hash: "sha-1", node: this.node, ver })
      return ver
    })
    this.verPromise = promise
    return promise
  }

  /** Resolves once the XEP-0115 verification hash for the current capabilities has been computed. */
  get ready(): Promise<string> {
    return this.verPromise
  }

  addFeature(feature: string): Promise<string> {
    this.features.add(feature)
    return this.refreshCapsHash()
  }

  removeFeature(feature: string): Promise<string> {
    this.features.delete(feature)
    return this.refreshCapsHash()
  }

  addIdentity(identity: CapabilityIdentity): Promise<string> {
    this.identities.push(identity)
    return this.refreshCapsHash()
  }

  addForm(form: CapabilityForm): Promise<string> {
    this.forms.push(form)
    return this.refreshCapsHash()
  }

  getOwnCapabilities(): Capabilities {
    return buildCapabilities(
      this.identities,
      Array.from(this.features),
      this.forms.map((f) => f.formType),
      this.forms.length > 0 ? this.forms : undefined
    )
  }

  async getCapsElement(): Promise<XmlElement> {
    const ver = await this.verPromise
    return capabilitiesStanzaPart({ hash: "sha-1", node: this.node, ver })
  }

  getCapsVer(): string | undefined {
    return this.cachedVer
  }

  getPeerCapsInfo(fullJid: string): PeerCapsInfo | undefined {
    return this.peerCaps.get(fullJid)
  }

  async getPeerCapabilities(fullJid: string): Promise<Capabilities | undefined> {
    const info = this.peerCaps.get(fullJid)
    if (!info) {
      return undefined
    }
    const cached = capabilitiesCache.get(info.ver)
    if (cached) {
      return cached
    }
    return await this.sendDiscoInfoQuery(fullJid, `${info.node}#${info.ver}`)
  }

  async hasFeature(jid: string, feature: string): Promise<boolean> {
    const peerCaps = await this.getPeerCapabilities(jid)
    const caps = peerCaps ?? (await this.sendDiscoInfoQuery(jid))
    return caps.features.includes(feature)
  }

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

  async sendDiscoItemQuery(to: string, node?: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to }, discoItemsQueryStanza(node))
    detectErrors(result)
    return Array.from(result.getElementsByTagName("item")).map((t) => fromElement<DiscoItem>(t, false))
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.peerCaps.clear()
  }
}
