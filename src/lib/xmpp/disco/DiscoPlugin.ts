import { fromElement } from "../../xml/fromElement.js"
import { findChildElement, getChildElements } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, type Unsubscribe } from "../BasePlugin.js"
import { Namespaces } from "../namespaces.js"
import { capabilitiesStanzaPart } from "../stanza.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { StanzaError } from "../xmpp.errors.js"
import { buildCapabilities, type Capabilities, type CapabilityForm, type CapabilityIdentity, toVerHash } from "./caps/capabilities.js"
import { capabilitiesCache } from "./caps/capabilitiesCache.js"
import {
  type DiscoItem,
  discoInfoQueryStanza,
  discoInfoResultStanza,
  discoItemsQueryStanza,
  discoItemsResultStanza,
} from "./discoElements.js"
import { fromDiscoResult } from "./discoResult.js"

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
  /** Optional capabilities cache map (defaults to the shared `capabilitiesCache`). */
  cache?: Map<string, Capabilities>
}

const DEFAULT_CAPS_NODE = "https://github.com/ideal-fortnight/xmpp"
const DEFAULT_IDENTITIES: CapabilityIdentity[] = [{ category: "client", type: "web", name: "ideal-fortnight" }]
const DEFAULT_FEATURES = [Namespaces.DISCO_INFO, Namespaces.DISCO_ITEMS, Namespaces.CAPS]

export class DiscoPlugin extends BaseXMPPPlugin {
  private node: string
  private identities: CapabilityIdentity[]
  private featureRefCounts = new Map<string, number>()
  private forms: CapabilityForm[]
  private items: DiscoItem[]
  private cachedVer?: string
  private cachedCapsElement?: XmlElement
  private verPromise: Promise<string>
  private peerCaps = new Map<string, PeerCapsInfo>()
  private readonly cache: Map<string, Capabilities>

  constructor(
    private xmpp: XMPPPluginAPI,
    options: DiscoPluginOptions = {}
  ) {
    super()
    this.cache = options.cache ?? capabilitiesCache
    this.node = options.node ?? DEFAULT_CAPS_NODE
    this.identities = options.identities ? [...options.identities] : [...DEFAULT_IDENTITIES]
    for (const feature of new Set([...DEFAULT_FEATURES, ...(options.features ?? [])])) {
      this.featureRefCounts.set(feature, 1)
    }
    this.forms = options.forms ? [...options.forms] : []
    this.items = options.items ? [...options.items] : []

    this.verPromise = this.refreshCapsHash()

    if (options.enableResponder !== false) {
      this.addCleanup(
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

      this.addCleanup(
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
      this.addCleanup(this.xmpp.registerPresenceExtension(() => this.cachedCapsElement))
    }

    // Track incoming XEP-0115 <c/> elements on presence stanzas
    this.addCleanup(
      this.xmpp.on({ tagName: "presence", xmlns: Namespaces.CLIENT }, (presence) => {
        const from = presence.getAttribute("from")
        if (!from) return
        if (presence.getAttribute("type") === "unavailable") {
          this.peerCaps.delete(from)
          return
        }
        const cElement = findChildElement(presence, "c", Namespaces.CAPS)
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
    const count = this.featureRefCounts.get(feature) ?? 0
    this.featureRefCounts.set(feature, count + 1)
    return count === 0 ? this.refreshCapsHash() : this.verPromise
  }

  removeFeature(feature: string): Promise<string> {
    const count = this.featureRefCounts.get(feature) ?? 0
    if (count === 0) {
      return this.verPromise
    }
    if (count <= 1) {
      this.featureRefCounts.delete(feature)
      return this.refreshCapsHash()
    }
    this.featureRefCounts.set(feature, count - 1)
    return this.verPromise
  }

  /**
   * Register a ref-counted feature and return an idempotent disposer that releases it.
   */
  registerFeature(feature: string): Unsubscribe {
    void this.addFeature(feature)
    let released = false
    return () => {
      if (released) return
      released = true
      void this.removeFeature(feature)
    }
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
      Array.from(this.featureRefCounts.keys()),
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

  /** Synchronously return cached capabilities for `fullJid` if known from its `<c/>` ver hash. */
  getCachedPeerCapabilities(fullJid: string): Capabilities | undefined {
    const info = this.peerCaps.get(fullJid)
    return info ? this.cache.get(info.ver) : undefined
  }

  async getPeerCapabilities(fullJid: string): Promise<Capabilities | undefined> {
    const info = this.peerCaps.get(fullJid)
    if (!info) {
      return undefined
    }
    const cached = this.cache.get(info.ver)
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
      const cachedCapabilities = this.cache.get(ver)
      if (cachedCapabilities) {
        return cachedCapabilities
      }
    }
    const discoResult = await this.xmpp.sendIq("get", { to }, discoInfoQueryStanza(node))
    const capabilities = fromDiscoResult(discoResult)
    if (ver) {
      // XEP-0115 §5.4: only cache capabilities if the computed verification string matches 'ver'
      if ((await toVerHash(capabilities)) === ver) {
        this.cache.set(ver, capabilities)
      }
    }

    return capabilities
  }

  async sendDiscoItemQuery(to: string, node?: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to }, discoItemsQueryStanza(node))
    const queryEl = findChildElement(result, "query", Namespaces.DISCO_ITEMS)
    return queryEl ? getChildElements(queryEl, "item").map((t) => fromElement<DiscoItem>(t, false)) : []
  }

  protected override onDispose(): void {
    this.peerCaps.clear()
  }
}
