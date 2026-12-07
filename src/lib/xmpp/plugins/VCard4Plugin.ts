import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import type { PubSubPlugin } from "./PubSubPlugin.js"

// XEP-0292: vCard4 Over XMPP — https://xmpp.org/extensions/xep-0292.html

export interface VCard4Name {
  surname?: string
  given?: string
  additional?: string
  prefix?: string
  suffix?: string
}

export interface VCard4 {
  fn?: string
  nickname?: string
  n?: VCard4Name
  emails?: string[]
  tels?: string[]
  impps?: string[]
  urls?: string[]
  title?: string
  role?: string
  org?: string
  note?: string
  bday?: string
  tz?: string
}

export interface VCard4Event {
  jid: string
  /** Parsed vCard4 profile, or `null` when cleared/retracted. */
  vcard: VCard4 | null
}

export interface VCard4PluginOptions {
  /** Optional DiscoPlugin to advertise `urn:xmpp:vcard4+notify` (falls back to PubSubPlugin's disco). */
  disco?: DiscoPlugin
  /** Invoked whenever a vCard4 PEP notification arrives. */
  onVCardUpdate?: (event: VCard4Event) => void
}

const DEFAULT_VCARD4_ITEM_ID = "current"

function getChildTagText(parent: Element, tag: string): string | undefined {
  const el = Array.from(parent.childNodes).find((n): n is Element => isElement(n) && n.tagName.toLowerCase() === tag)
  const text = el?.textContent
  return text ? text : undefined
}

function getChildValue(parent: Element, preferredTags: string[]): string | undefined {
  for (const tag of preferredTags) {
    const val = getChildTagText(parent, tag)
    if (val !== undefined) {
      return val
    }
  }
  const direct = parent.textContent?.trim()
  return direct ? direct : undefined
}

/** Parse a RFC 6351 / XEP-0292 `<vcard xmlns="urn:ietf:params:xml:ns:vcard-4.0">` element. */
export function parseVCard4(element: Element): VCard4 {
  const vcardEl =
    element.tagName.toLowerCase() === "vcard"
      ? element
      : Array.from(element.childNodes).find(
          (n): n is Element => isElement(n) && n.tagName.toLowerCase() === "vcard" && n.getAttribute("xmlns") === Namespaces.VCARD4
        )
  if (!vcardEl) {
    return {}
  }

  const vcard: VCard4 = {}
  const emails: string[] = []
  const tels: string[] = []
  const impps: string[] = []
  const urls: string[] = []

  for (const child of Array.from(vcardEl.childNodes)) {
    if (!isElement(child)) continue
    switch (child.tagName.toLowerCase()) {
      case "fn": {
        const val = getChildValue(child, ["text"])
        if (val !== undefined) vcard.fn = val
        break
      }
      case "nickname": {
        const val = getChildValue(child, ["text"])
        if (val !== undefined) vcard.nickname = val
        break
      }
      case "n": {
        const surname = getChildTagText(child, "surname")
        const given = getChildTagText(child, "given")
        const additional = getChildTagText(child, "additional")
        const prefix = getChildTagText(child, "prefix")
        const suffix = getChildTagText(child, "suffix")
        vcard.n = {
          ...(surname !== undefined ? { surname } : {}),
          ...(given !== undefined ? { given } : {}),
          ...(additional !== undefined ? { additional } : {}),
          ...(prefix !== undefined ? { prefix } : {}),
          ...(suffix !== undefined ? { suffix } : {}),
        }
        break
      }
      case "email": {
        const val = getChildValue(child, ["text", "uri"])
        if (val) emails.push(val)
        break
      }
      case "tel": {
        const val = getChildValue(child, ["uri", "text"])
        if (val) tels.push(val)
        break
      }
      case "impp": {
        const val = getChildValue(child, ["uri", "text"])
        if (val) impps.push(val)
        break
      }
      case "url": {
        const val = getChildValue(child, ["uri", "text"])
        if (val) urls.push(val)
        break
      }
      case "title": {
        const val = getChildValue(child, ["text"])
        if (val !== undefined) vcard.title = val
        break
      }
      case "role": {
        const val = getChildValue(child, ["text"])
        if (val !== undefined) vcard.role = val
        break
      }
      case "org": {
        const val = getChildValue(child, ["text"])
        if (val !== undefined) vcard.org = val
        break
      }
      case "note": {
        const val = getChildValue(child, ["text"])
        if (val !== undefined) vcard.note = val
        break
      }
      case "bday": {
        const val = getChildValue(child, ["date", "date-time", "text"])
        if (val !== undefined) vcard.bday = val
        break
      }
      case "tz": {
        const val = getChildValue(child, ["text", "utc-offset", "uri"])
        if (val !== undefined) vcard.tz = val
        break
      }
    }
  }

  if (emails.length > 0) vcard.emails = emails
  if (tels.length > 0) vcard.tels = tels
  if (impps.length > 0) vcard.impps = impps
  if (urls.length > 0) vcard.urls = urls
  return vcard
}

/** Build a RFC 6351 / XEP-0292 `<vcard xmlns="urn:ietf:params:xml:ns:vcard-4.0">` element. */
export function buildVCard4Element(vcard: VCard4): XmlElement {
  const children: XmlElement[] = []

  if (vcard.fn !== undefined) children.push(h("fn", {}, h("text", {}, vcard.fn)))
  if (vcard.nickname !== undefined) children.push(h("nickname", {}, h("text", {}, vcard.nickname)))
  if (vcard.n) {
    const nChildren: XmlElement[] = [
      h("surname", {}, vcard.n.surname),
      h("given", {}, vcard.n.given),
      h("additional", {}, vcard.n.additional),
      h("prefix", {}, vcard.n.prefix),
      h("suffix", {}, vcard.n.suffix),
    ]
    children.push(h("n", {}, nChildren))
  }
  if (vcard.emails) {
    for (const email of vcard.emails) {
      children.push(h("email", {}, h("text", {}, email)))
    }
  }
  if (vcard.tels) {
    for (const tel of vcard.tels) {
      children.push(h("tel", {}, h(tel.startsWith("tel:") ? "uri" : "text", {}, tel)))
    }
  }
  if (vcard.impps) {
    for (const impp of vcard.impps) {
      children.push(h("impp", {}, h("uri", {}, impp)))
    }
  }
  if (vcard.urls) {
    for (const url of vcard.urls) {
      children.push(h("url", {}, h("uri", {}, url)))
    }
  }
  if (vcard.title !== undefined) children.push(h("title", {}, h("text", {}, vcard.title)))
  if (vcard.role !== undefined) children.push(h("role", {}, h("text", {}, vcard.role)))
  if (vcard.org !== undefined) children.push(h("org", {}, h("text", {}, vcard.org)))
  if (vcard.note !== undefined) children.push(h("note", {}, h("text", {}, vcard.note)))
  if (vcard.bday !== undefined) children.push(h("bday", {}, h("date", {}, vcard.bday)))
  if (vcard.tz !== undefined) children.push(h("tz", {}, h("text", {}, vcard.tz)))

  return h("vcard", { xmlns: Namespaces.VCARD4 }, children.length > 0 ? children : undefined)
}

export class VCard4Plugin extends BaseXMPPPlugin {
  private cache = new Map<string, VCard4>()
  private listeners = new ListenerSet<[event: VCard4Event]>()

  constructor(
    private pubsub: PubSubPlugin,
    options: VCard4PluginOptions = {}
  ) {
    super()
    if (options.onVCardUpdate) {
      this.listeners.add(options.onVCardUpdate)
    }

    this.registerDiscoFeature(options.disco ?? this.pubsub.disco, `${Namespaces.VCARD4_PEP}+notify`)

    this.addCleanup(
      this.pubsub.onEvent(Namespaces.VCARD4_PEP, (event) => {
        const jid = event.from ? getBareJidFromJid(event.from) : this.pubsub.getOwnBareJid()
        if (!jid) {
          return
        }

        if (event.type === "retract" || event.type === "purge" || event.type === "delete") {
          this.cache.delete(jid)
          this.listeners.emit({ jid, vcard: null })
          return
        }

        if (event.type === "items" && event.items && event.items.length > 0) {
          const item = event.items[0]
          if (item.payload) {
            const vcard = parseVCard4(item.payload)
            this.cache.set(jid, vcard)
            this.listeners.emit({ jid, vcard })
          }
        }
      })
    )
  }

  /** Return the cached vCard4 profile for a bare JID. */
  getCachedVCard(jid: string): VCard4 | undefined {
    return this.cache.get(getBareJidFromJid(jid))
  }

  /** Fetch a user's vCard4 from PEP node `urn:xmpp:vcard4` (omit `jid` for own profile). */
  async getVCard(jid?: string): Promise<VCard4 | undefined> {
    const target = jid ? getBareJidFromJid(jid) : undefined
    const items = await this.pubsub.getItems(Namespaces.VCARD4_PEP, { to: target })
    const payload = items[0]?.payload
    const vcard = payload ? parseVCard4(payload) : undefined
    const cacheJid = target ?? this.pubsub.getOwnBareJid()
    if (cacheJid) {
      if (vcard) {
        this.cache.set(cacheJid, vcard)
      } else {
        this.cache.delete(cacheJid)
      }
    }
    return vcard
  }

  /** Publish the user's own vCard4 profile to PEP node `urn:xmpp:vcard4`. */
  async setVCard(vcard: VCard4, itemId = DEFAULT_VCARD4_ITEM_ID): Promise<void> {
    await this.pubsub.publish(Namespaces.VCARD4_PEP, itemId, buildVCard4Element(vcard))
    const ownBare = this.pubsub.getOwnBareJid()
    if (ownBare) {
      this.cache.set(ownBare, vcard)
    }
  }

  /** Clear/retract the user's published vCard4 PEP item. */
  async clearVCard(itemId = DEFAULT_VCARD4_ITEM_ID): Promise<void> {
    await this.pubsub.retractItem(Namespaces.VCARD4_PEP, itemId, true)
    const ownBare = this.pubsub.getOwnBareJid()
    if (ownBare) {
      this.cache.delete(ownBare)
    }
  }

  onVCardUpdate(callback: (event: VCard4Event) => void): () => void {
    return this.listeners.add(callback)
  }

  protected override onDispose(): void {
    this.listeners.clear()
    this.cache.clear()
  }
}
