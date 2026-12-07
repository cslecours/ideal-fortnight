import { b64ToBytes, bytesToB64 } from "../../crypto/b64.js"
import { createElement as h } from "../../xml/createElement.js"
import { isElement, parseXml } from "../../xml/parseXml.js"
import { render } from "../../xml/render.js"
import { getXmlSerializer } from "../../xml/shims.js"
import type { XmlElement, XmlNode } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0384: OMEMO Encryption (urn:xmpp:omemo:2) — https://xmpp.org/extensions/xep-0384.html
// XEP-0420: Stanza Content Encryption (urn:xmpp:sce:1) — https://xmpp.org/extensions/xep-0420.html

export interface OmemoDeviceInfo {
  id: number
  label?: string
}

export interface OmemoBundle {
  signedPreKeyId: number
  signedPreKeyPublic: Uint8Array
  signedPreKeySignature: Uint8Array
  identityKeyPublic: Uint8Array
  preKeys: Array<{ id: number; publicKey: Uint8Array }>
}

export interface OmemoEncryptedKey {
  rid: number
  kex: boolean
  data: Uint8Array
}

export interface OmemoEncryptedPayload {
  sid: number
  keysByJid: Map<string, OmemoEncryptedKey[]>
  payload?: Uint8Array
}

export interface SceEnvelope {
  contentXml: string
  contentElements: Element[]
  from?: string
  to?: string
  timestamp?: string
  rpad?: string
}

export function buildDeviceListElement(devices: OmemoDeviceInfo[]): XmlElement {
  return h(
    "devices",
    { xmlns: Namespaces.OMEMO },
    devices.map((d) => h("device", { id: String(d.id), ...(d.label ? { label: d.label } : {}) }))
  )
}

export function parseDeviceListElement(element: Element): OmemoDeviceInfo[] {
  const devicesEl =
    element.tagName === "devices" && element.getAttribute("xmlns") === Namespaces.OMEMO
      ? element
      : Array.from(element.childNodes).find(
          (n): n is Element => isElement(n) && n.tagName === "devices" && n.getAttribute("xmlns") === Namespaces.OMEMO
        )

  if (!devicesEl) {
    return []
  }

  const devices: OmemoDeviceInfo[] = []
  for (const child of Array.from(devicesEl.childNodes)) {
    if (!isElement(child) || child.tagName !== "device") {
      continue
    }
    const idAttr = child.getAttribute("id")
    const id = idAttr ? Number.parseInt(idAttr, 10) : Number.NaN
    if (!Number.isInteger(id) || id < 1) {
      continue
    }
    const label = child.getAttribute("label") ?? undefined
    devices.push({ id, ...(label ? { label } : {}) })
  }
  return devices
}

export function buildBundleElement(bundle: OmemoBundle): XmlElement {
  return h("bundle", { xmlns: Namespaces.OMEMO }, [
    h("spk", { id: String(bundle.signedPreKeyId) }, bytesToB64(bundle.signedPreKeyPublic)),
    h("spks", {}, bytesToB64(bundle.signedPreKeySignature)),
    h("ik", {}, bytesToB64(bundle.identityKeyPublic)),
    h(
      "prekeys",
      {},
      bundle.preKeys.map((pk) => h("pk", { id: String(pk.id) }, bytesToB64(pk.publicKey)))
    ),
  ])
}

export function parseBundleElement(element: Element): OmemoBundle | undefined {
  const bundleEl =
    element.tagName === "bundle" && element.getAttribute("xmlns") === Namespaces.OMEMO
      ? element
      : Array.from(element.childNodes).find(
          (n): n is Element => isElement(n) && n.tagName === "bundle" && n.getAttribute("xmlns") === Namespaces.OMEMO
        )

  if (!bundleEl) {
    return undefined
  }

  const children = Array.from(bundleEl.childNodes).filter(isElement)
  const spkEl = children.find((el) => el.tagName === "spk")
  const spksEl = children.find((el) => el.tagName === "spks")
  const ikEl = children.find((el) => el.tagName === "ik")
  const prekeysEl = children.find((el) => el.tagName === "prekeys")

  if (!spkEl || !spksEl || !ikEl || !prekeysEl) {
    return undefined
  }

  const signedPreKeyId = Number.parseInt(spkEl.getAttribute("id") ?? "", 10)
  const spkB64 = spkEl.textContent?.trim()
  const spksB64 = spksEl.textContent?.trim()
  const ikB64 = ikEl.textContent?.trim()
  if (!Number.isInteger(signedPreKeyId) || !spkB64 || !spksB64 || !ikB64) {
    return undefined
  }

  const preKeys: Array<{ id: number; publicKey: Uint8Array }> = []
  for (const pkEl of Array.from(prekeysEl.childNodes).filter(isElement)) {
    if (pkEl.tagName !== "pk") continue
    const id = Number.parseInt(pkEl.getAttribute("id") ?? "", 10)
    const pkB64 = pkEl.textContent?.trim()
    if (Number.isInteger(id) && pkB64) {
      preKeys.push({ id, publicKey: b64ToBytes(pkB64) })
    }
  }

  return {
    signedPreKeyId,
    signedPreKeyPublic: b64ToBytes(spkB64),
    signedPreKeySignature: b64ToBytes(spksB64),
    identityKeyPublic: b64ToBytes(ikB64),
    preKeys,
  }
}

export function buildEncryptedElement(encrypted: OmemoEncryptedPayload): XmlElement {
  const keysElements: XmlElement[] = []
  for (const [jid, keys] of encrypted.keysByJid.entries()) {
    keysElements.push(
      h(
        "keys",
        { jid },
        keys.map((k) =>
          h(
            "key",
            {
              rid: String(k.rid),
              ...(k.kex ? { kex: "true" } : {}),
            },
            bytesToB64(k.data)
          )
        )
      )
    )
  }

  const children: XmlElement[] = [h("header", { sid: String(encrypted.sid) }, keysElements)]
  if (encrypted.payload) {
    children.push(h("payload", {}, bytesToB64(encrypted.payload)))
  }

  return h("encrypted", { xmlns: Namespaces.OMEMO }, children)
}

export function parseEncryptedElement(messageOrEncrypted: Element): OmemoEncryptedPayload | undefined {
  const encryptedEl =
    messageOrEncrypted.tagName === "encrypted" && messageOrEncrypted.getAttribute("xmlns") === Namespaces.OMEMO
      ? messageOrEncrypted
      : Array.from(messageOrEncrypted.childNodes).find(
          (n): n is Element => isElement(n) && n.tagName === "encrypted" && n.getAttribute("xmlns") === Namespaces.OMEMO
        )

  if (!encryptedEl) {
    return undefined
  }

  const children = Array.from(encryptedEl.childNodes).filter(isElement)
  const headerEl = children.find((el) => el.tagName === "header")
  if (!headerEl) {
    return undefined
  }

  const sid = Number.parseInt(headerEl.getAttribute("sid") ?? "", 10)
  if (!Number.isInteger(sid) || sid < 1) {
    return undefined
  }

  const keysByJid = new Map<string, OmemoEncryptedKey[]>()
  for (const keysEl of Array.from(headerEl.childNodes).filter(isElement)) {
    if (keysEl.tagName !== "keys") continue
    const jid = keysEl.getAttribute("jid")
    if (!jid) continue

    const parsedKeys: OmemoEncryptedKey[] = []
    for (const keyEl of Array.from(keysEl.childNodes).filter(isElement)) {
      if (keyEl.tagName !== "key") continue
      const rid = Number.parseInt(keyEl.getAttribute("rid") ?? "", 10)
      const dataB64 = keyEl.textContent?.trim()
      if (!Number.isInteger(rid) || !dataB64) continue
      const kexAttr = keyEl.getAttribute("kex")
      parsedKeys.push({
        rid,
        kex: kexAttr === "true" || kexAttr === "1",
        data: b64ToBytes(dataB64),
      })
    }
    if (parsedKeys.length > 0) {
      keysByJid.set(jid, parsedKeys)
    }
  }

  const payloadEl = children.find((el) => el.tagName === "payload")
  const payloadB64 = payloadEl?.textContent?.trim()

  return {
    sid,
    keysByJid,
    ...(payloadB64 ? { payload: b64ToBytes(payloadB64) } : {}),
  }
}

/**
 * Build a XEP-0420 Stanza Content Encryption `<envelope xmlns="urn:xmpp:sce:1">` XML string.
 */
export function buildSceEnvelope(options: { content: XmlNode; from?: string; to?: string; timestamp?: string; rpad?: string }): string {
  const children: XmlElement[] = [h("content", {}, options.content)]
  if (options.rpad !== undefined) {
    children.push(h("rpad", {}, options.rpad))
  }
  if (options.from) {
    children.push(h("from", { jid: options.from }))
  }
  if (options.to) {
    children.push(h("to", { jid: options.to }))
  }
  if (options.timestamp) {
    children.push(h("time", { stamp: options.timestamp }))
  }
  return render(h("envelope", { xmlns: Namespaces.SCE }, children))
}

/**
 * Parse a decrypted XEP-0420 `<envelope xmlns="urn:xmpp:sce:1">` XML string.
 */
export function parseSceEnvelope(xml: string): SceEnvelope {
  const root = parseXml(xml)
  if (root.tagName !== "envelope" || root.getAttribute("xmlns") !== Namespaces.SCE) {
    throw new Error("Invalid XEP-0420 SCE envelope")
  }

  const children = Array.from(root.childNodes).filter(isElement)
  const contentEl = children.find((el) => el.tagName === "content")
  if (!contentEl) {
    throw new Error("Missing <content> in XEP-0420 SCE envelope")
  }

  const contentElements = Array.from(contentEl.childNodes).filter(isElement)
  const from = children.find((el) => el.tagName === "from")?.getAttribute("jid") ?? undefined
  const to = children.find((el) => el.tagName === "to")?.getAttribute("jid") ?? undefined
  const timestamp = children.find((el) => el.tagName === "time")?.getAttribute("stamp") ?? undefined
  const rpad = children.find((el) => el.tagName === "rpad")?.textContent ?? undefined

  return {
    contentXml: getXmlSerializer().serializeToString(contentEl),
    contentElements,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(timestamp ? { timestamp } : {}),
    ...(rpad !== undefined ? { rpad } : {}),
  }
}
