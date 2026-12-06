import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { BaseXMPPPlugin } from "../BasePlugin"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { Namespaces } from "../namespaces"
import type { XMPPPluginAPI } from "../XMPP.api"

// XEP-0363: HTTP File Upload — https://xmpp.org/extensions/xep-0363.html
// XEP-0066: Out of Band Data — https://xmpp.org/extensions/xep-0066.html

export interface UploadServiceInfo {
  jid: string
  maxFileSize?: number
}

export interface UploadSlot {
  putUrl: string
  putHeaders: Record<string, string>
  getUrl: string
}

export interface OobData {
  url: string
  desc?: string
}

export interface HttpUploadPluginOptions {
  /** DiscoPlugin used to discover the server's HTTP Upload service and max-file-size. */
  disco?: DiscoPlugin
  /** Optional explicit upload service JID to skip service discovery. */
  uploadServiceJid?: string
  /** Optional custom fetch implementation (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch
}

export interface UploadFileOptions {
  uploadServiceJid?: string
  fetchImpl?: typeof fetch
}

/** XEP-0363 §5: Only these server-provided headers are permitted on the PUT request. */
const ALLOWED_SLOT_HEADERS = new Map<string, string>([
  ["authorization", "Authorization"],
  ["cookie", "Cookie"],
  ["expires", "Expires"],
])

/**
 * Filter and sanitize PUT headers from an upload slot according to XEP-0363 §5.
 */
export function sanitizeSlotHeaders(rawHeaders: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(rawHeaders)) {
    const canonical = ALLOWED_SLOT_HEADERS.get(name.trim().toLowerCase())
    if (!canonical) {
      continue
    }
    const sanitizedValue = value.replace(/[\r\n]+/g, "").trim()
    result[canonical] = sanitizedValue
  }
  return result
}

/**
 * Build a XEP-0066 Out of Band Data element (`<x xmlns="jabber:x:oob">`) for attaching to messages.
 */
export function oobElement(url: string, desc?: string): XmlElement {
  const children: XmlElement[] = [h("url", {}, url)]
  if (desc !== undefined) {
    children.push(h("desc", {}, desc))
  }
  return h("x", { xmlns: Namespaces.OOB }, children)
}

/**
 * Parse a XEP-0066 `<x xmlns="jabber:x:oob">` element from a stanza or directly.
 */
export function parseOob(element: Element): OobData | undefined {
  const oobEl =
    element.tagName === "x" && element.getAttribute("xmlns") === Namespaces.OOB
      ? element
      : Array.from(element.childNodes).find(
          (n): n is Element => isElement(n) && n.tagName === "x" && n.getAttribute("xmlns") === Namespaces.OOB
        )
  if (!oobEl) {
    return undefined
  }
  const urlEl = Array.from(oobEl.childNodes).find((n): n is Element => isElement(n) && n.tagName === "url")
  const url = urlEl?.textContent?.trim()
  if (!url) {
    return undefined
  }
  const descEl = Array.from(oobEl.childNodes).find((n): n is Element => isElement(n) && n.tagName === "desc")
  const desc = descEl?.textContent ?? undefined
  return {
    url,
    ...(desc !== undefined ? { desc } : {}),
  }
}

export function parseUploadSlot(iqResult: Element): UploadSlot {
  const slotEl = Array.from(iqResult.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "slot" && n.getAttribute("xmlns") === Namespaces.HTTP_UPLOAD
  )
  if (!slotEl) {
    throw new Error("Missing <slot> element in HTTP Upload response")
  }

  const putEl = Array.from(slotEl.childNodes).find((n): n is Element => isElement(n) && n.tagName === "put")
  const getEl = Array.from(slotEl.childNodes).find((n): n is Element => isElement(n) && n.tagName === "get")
  const putUrl = putEl?.getAttribute("url")
  const getUrl = getEl?.getAttribute("url")

  if (!putUrl || !getUrl) {
    throw new Error("Invalid <slot> response: missing <put> or <get> url")
  }

  const rawHeaders: Record<string, string> = {}
  if (putEl) {
    for (const child of Array.from(putEl.childNodes)) {
      if (!isElement(child) || child.tagName !== "header") {
        continue
      }
      const headerName = child.getAttribute("name")
      if (headerName) {
        rawHeaders[headerName] = child.textContent ?? ""
      }
    }
  }

  return {
    putUrl,
    putHeaders: sanitizeSlotHeaders(rawHeaders),
    getUrl,
  }
}

export class HttpUploadPlugin extends BaseXMPPPlugin {
  private cachedService?: UploadServiceInfo
  private readonly disco?: DiscoPlugin
  private readonly defaultFetch?: typeof fetch

  constructor(
    private xmpp: XMPPPluginAPI,
    options: HttpUploadPluginOptions = {}
  ) {
    super()
    this.disco = options.disco
    this.defaultFetch = options.fetchImpl
    if (options.uploadServiceJid) {
      this.cachedService = { jid: options.uploadServiceJid }
    }
  }

  /** Return the cached upload service info, if discovered or configured. */
  getUploadService(): UploadServiceInfo | undefined {
    return this.cachedService
  }

  /**
   * Discover an HTTP Upload service (`urn:xmpp:http:upload:0`) via XEP-0030 Service Discovery
   * and extract `max-file-size` from its XEP-0128 data form if advertised.
   */
  async discoverUploadService(domain = this.xmpp.context.domain): Promise<UploadServiceInfo | undefined> {
    if (!this.disco) {
      throw new Error("DiscoPlugin is required to discover the HTTP Upload service")
    }
    if (!domain) {
      throw new Error("Cannot discover HTTP Upload service without a domain")
    }

    const items = await this.disco.sendDiscoItemQuery(domain)
    for (const item of items) {
      if (!item.jid) continue
      try {
        const caps = await this.disco.sendDiscoInfoQuery(item.jid)
        if (!caps.features.includes(Namespaces.HTTP_UPLOAD)) {
          continue
        }
        let maxFileSize: number | undefined
        const uploadForm = caps.forms?.find((f) => f.formType === Namespaces.HTTP_UPLOAD)
        const maxSizeRaw = uploadForm?.fields.find((f) => f.var === "max-file-size")?.values[0]
        if (maxSizeRaw !== undefined) {
          const parsed = Number.parseInt(maxSizeRaw, 10)
          if (!Number.isNaN(parsed)) {
            maxFileSize = parsed
          }
        }
        this.cachedService = {
          jid: item.jid,
          ...(maxFileSize !== undefined ? { maxFileSize } : {}),
        }
        return this.cachedService
      } catch {
        // Ignore individual disco#info errors on unrelated server components
      }
    }

    return undefined
  }

  /**
   * Request a PUT/GET upload slot from the upload service (XEP-0363 §4).
   */
  async requestSlot(filename: string, size: number, contentType?: string, uploadServiceJid?: string): Promise<UploadSlot> {
    let targetJid = uploadServiceJid ?? this.cachedService?.jid
    if (!targetJid) {
      const discovered = await this.discoverUploadService()
      targetJid = discovered?.jid
    }
    if (!targetJid) {
      throw new Error("No HTTP Upload service available")
    }

    const requestEl = h("request", {
      xmlns: Namespaces.HTTP_UPLOAD,
      filename,
      size: String(size),
      ...(contentType ? { "content-type": contentType } : {}),
    })

    const result = await this.xmpp.sendIq("get", { to: targetJid }, requestEl)
    return parseUploadSlot(result)
  }

  /**
   * Request an upload slot, HTTP PUT the file with validated XEP-0363 headers, and return the public `getUrl`.
   */
  async uploadFile(file: Blob | Uint8Array, filename: string, contentType: string, options: UploadFileOptions = {}): Promise<string> {
    const size = file instanceof Uint8Array ? file.byteLength : file.size

    if (!options.uploadServiceJid && !this.cachedService) {
      await this.discoverUploadService()
    }
    if (this.cachedService?.maxFileSize !== undefined && size > this.cachedService.maxFileSize) {
      throw new Error(`File size (${size} bytes) exceeds upload service limit (${this.cachedService.maxFileSize} bytes)`)
    }

    const slot = await this.requestSlot(filename, size, contentType, options.uploadServiceJid)
    const fetchFn = options.fetchImpl ?? this.defaultFetch ?? globalThis.fetch
    if (!fetchFn) {
      throw new Error("No fetch implementation available for HTTP File Upload")
    }

    const headers: Record<string, string> = {
      ...slot.putHeaders,
      "Content-Type": contentType,
    }

    let body: BodyInit
    if (file instanceof Uint8Array) {
      const copy = new Uint8Array(new ArrayBuffer(file.byteLength))
      copy.set(file)
      body = copy
    } else {
      body = file
    }

    const response = await fetchFn(slot.putUrl, {
      method: "PUT",
      headers,
      body,
    })

    if (!response.ok) {
      throw new Error(`HTTP File Upload PUT failed with status ${response.status}`)
    }

    return slot.getUrl
  }

  protected override onDispose(): void {
    this.cachedService = undefined
  }
}
