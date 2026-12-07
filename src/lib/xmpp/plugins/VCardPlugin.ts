import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"

// XEP-0054: vcard-temp — https://xmpp.org/extensions/xep-0054.html

export interface VCardName {
  family?: string
  given?: string
  middle?: string
}

export interface VCardPhoto {
  type?: string
  binval?: string
  extval?: string
}

export interface VCard {
  fn?: string
  nickname?: string
  n?: VCardName
  email?: string
  role?: string
  title?: string
  desc?: string
  url?: string
  photo?: VCardPhoto
}

export interface VCardPluginOptions {
  disco?: DiscoPlugin
}

function getChildByTagCaseInsensitive(parent: Element, tagName: string): Element | undefined {
  const lower = tagName.toLowerCase()
  return Array.from(parent.childNodes).find((n): n is Element => isElement(n) && n.tagName.toLowerCase() === lower)
}

export function parseVCard(element: Element): VCard {
  const vcard: VCard = {}

  for (const current of Array.from(element.childNodes)) {
    if (!isElement(current)) {
      continue
    }
    const tag = current.tagName.toLowerCase()
    switch (tag) {
      case "fn":
        vcard.fn = current.textContent ?? ""
        break
      case "nickname":
        vcard.nickname = current.textContent ?? ""
        break
      case "n": {
        const family = getChildByTagCaseInsensitive(current, "FAMILY")?.textContent ?? undefined
        const given = getChildByTagCaseInsensitive(current, "GIVEN")?.textContent ?? undefined
        const middle = getChildByTagCaseInsensitive(current, "MIDDLE")?.textContent ?? undefined
        vcard.n = {
          ...(family !== undefined ? { family } : {}),
          ...(given !== undefined ? { given } : {}),
          ...(middle !== undefined ? { middle } : {}),
        }
        break
      }
      case "email": {
        const userId = getChildByTagCaseInsensitive(current, "USERID")?.textContent
        vcard.email = (userId ?? current.textContent ?? "").trim()
        break
      }
      case "role":
        vcard.role = current.textContent ?? ""
        break
      case "title":
        vcard.title = current.textContent ?? ""
        break
      case "desc":
        vcard.desc = current.textContent ?? ""
        break
      case "url":
        vcard.url = current.textContent ?? ""
        break
      case "photo": {
        const type = getChildByTagCaseInsensitive(current, "TYPE")?.textContent?.trim()
        const binval = getChildByTagCaseInsensitive(current, "BINVAL")?.textContent?.replace(/\s+/g, "")
        const extval = getChildByTagCaseInsensitive(current, "EXTVAL")?.textContent?.trim()
        vcard.photo = {
          ...(type ? { type } : {}),
          ...(binval ? { binval } : {}),
          ...(extval ? { extval } : {}),
        }
        break
      }
    }
  }

  return vcard
}

export function buildVCardElement(vcard: VCard): XmlElement {
  const children: XmlElement[] = []

  if (vcard.fn !== undefined) {
    children.push(h("FN", {}, vcard.fn))
  }
  if (vcard.nickname !== undefined) {
    children.push(h("NICKNAME", {}, vcard.nickname))
  }
  if (vcard.n) {
    const nChildren: XmlElement[] = []
    if (vcard.n.family !== undefined) nChildren.push(h("FAMILY", {}, vcard.n.family))
    if (vcard.n.given !== undefined) nChildren.push(h("GIVEN", {}, vcard.n.given))
    if (vcard.n.middle !== undefined) nChildren.push(h("MIDDLE", {}, vcard.n.middle))
    children.push(h("N", {}, nChildren))
  }
  if (vcard.email !== undefined) {
    children.push(h("EMAIL", {}, [h("INTERNET"), h("PREF"), h("USERID", {}, vcard.email)]))
  }
  if (vcard.role !== undefined) {
    children.push(h("ROLE", {}, vcard.role))
  }
  if (vcard.title !== undefined) {
    children.push(h("TITLE", {}, vcard.title))
  }
  if (vcard.desc !== undefined) {
    children.push(h("DESC", {}, vcard.desc))
  }
  if (vcard.url !== undefined) {
    children.push(h("URL", {}, vcard.url))
  }
  if (vcard.photo) {
    const photoChildren: XmlElement[] = []
    if (vcard.photo.type) photoChildren.push(h("TYPE", {}, vcard.photo.type))
    if (vcard.photo.binval) photoChildren.push(h("BINVAL", {}, vcard.photo.binval))
    if (vcard.photo.extval) photoChildren.push(h("EXTVAL", {}, vcard.photo.extval))
    children.push(h("PHOTO", {}, photoChildren))
  }

  return h("vCard", { xmlns: Namespaces.VCARD_TEMP }, children.length > 0 ? children : undefined)
}

export class VCardPlugin extends BaseXMPPPlugin {
  constructor(
    private xmpp: XMPPPluginAPI,
    options: VCardPluginOptions = {}
  ) {
    super()
    this.registerDiscoFeature(options.disco, Namespaces.VCARD_TEMP)
  }

  /**
   * Retrieve a vCard. Omit `to` to fetch your own vCard.
   */
  async retrieveInfo(to?: string): Promise<VCard | null> {
    const result = await this.xmpp.sendIq("get", to ? { to } : {}, h("vCard", { xmlns: Namespaces.VCARD_TEMP }))

    const vCard = Array.from(result.childNodes).find((n): n is Element => isElement(n) && n.tagName.toLowerCase() === "vcard")
    if (vCard) {
      return parseVCard(vCard)
    }
    return null
  }

  /**
   * Publish or update your own vCard via XEP-0054 `iq set`.
   */
  async setInfo(vcard: VCard): Promise<void> {
    await this.xmpp.sendIq("set", {}, buildVCardElement(vcard))
  }
}

/** @deprecated Use `VCardPlugin`. */
export { VCardPlugin as VCardTempPlugin }
