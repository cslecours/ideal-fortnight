import { createElement as h } from "../../xml/createElement.js"
import { findChildElement, getChildText } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"

// XEP-0092: Software Version — https://xmpp.org/extensions/xep-0092.html

export interface SoftwareVersion {
  name: string
  version: string
  os?: string
}

export interface SoftwareVersionPluginOptions {
  /** Optional DiscoPlugin to advertise `jabber:iq:version` when responder is enabled. */
  disco?: DiscoPlugin
  /** Software name returned in inbound version queries (default: "ideal-fortnight"). */
  name?: string
  /** Software version returned in inbound version queries (default: "1.0.0"). */
  version?: string
  /** Optional OS string returned in inbound version queries (omitted by default for privacy). */
  os?: string
  /** Respond to incoming `jabber:iq:version` IQ get queries (default: true). */
  enableResponder?: boolean
}

export function buildSoftwareVersionElement(info: SoftwareVersion): XmlElement {
  const children: XmlElement[] = [h("name", {}, info.name), h("version", {}, info.version)]
  if (info.os) {
    children.push(h("os", {}, info.os))
  }
  return h("query", { xmlns: Namespaces.VERSION }, children)
}

export function parseSoftwareVersion(element: Element): SoftwareVersion | undefined {
  const queryEl =
    element.tagName === "query" && element.getAttribute("xmlns") === Namespaces.VERSION
      ? element
      : findChildElement(element, "query", Namespaces.VERSION)

  if (!queryEl) {
    return undefined
  }

  const name = getChildText(queryEl, "name")
  const version = getChildText(queryEl, "version")
  if (name === undefined || version === undefined) {
    return undefined
  }

  const os = getChildText(queryEl, "os")
  return {
    name,
    version,
    ...(os !== undefined ? { os } : {}),
  }
}

export class SoftwareVersionPlugin extends BaseXMPPPlugin {
  private readonly info: SoftwareVersion

  constructor(
    private xmpp: XMPPPluginAPI,
    options: SoftwareVersionPluginOptions = {}
  ) {
    super()
    this.info = {
      name: options.name ?? "ideal-fortnight",
      version: options.version ?? "1.0.0",
      ...(options.os !== undefined ? { os: options.os } : {}),
    }

    if (options.enableResponder !== false) {
      this.registerDiscoFeature(options.disco, Namespaces.VERSION)
      this.addCleanup(
        this.xmpp.registerIqHandler({ type: "get", childTagName: "query", xmlns: Namespaces.VERSION }, () =>
          buildSoftwareVersionElement(this.info)
        )
      )
    }
  }

  /**
   * Query a remote entity (server, component, or full JID) for its XEP-0092 software version.
   */
  async queryVersion(to: string): Promise<SoftwareVersion> {
    const result = await this.xmpp.sendIq("get", { to }, h("query", { xmlns: Namespaces.VERSION }))
    const parsed = parseSoftwareVersion(result)
    if (!parsed) {
      throw new Error("Invalid XEP-0092 software version response")
    }
    return parsed
  }
}
