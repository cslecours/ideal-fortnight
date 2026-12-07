import { b64ToBytes, bytesToB64 } from "../../crypto/b64.js"
import { constantTimeEqual, digest, getCrypto, type HashAlgorithm, randomBytes, toArrayBufferBytes } from "../../crypto/crypto.ponyfill.js"
import { createElement as h } from "../../xml/createElement.js"
import { findChildElement, isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0300: Use of Cryptographic Hash Functions in XMPP — https://xmpp.org/extensions/xep-0300.html
// XEP-0446: File Metadata Element — https://xmpp.org/extensions/xep-0446.html
// XEP-0447: Stateless File Sharing — https://xmpp.org/extensions/xep-0447.html
// XEP-0448: Encryption for Stateless File Sharing — https://xmpp.org/extensions/xep-0448.html

export type XmppHashAlgo = "sha-256" | "sha-512" | "sha-1" | (string & {})

export interface FileHash {
  algo: XmppHashAlgo
  /** Base64-encoded hash digest (XEP-0300). */
  value: string
}

export interface FileThumbnail {
  uri: string
  mediaType?: string
  width?: number
  height?: number
}

export interface FileMetadata {
  name?: string
  mediaType?: string
  size?: number
  desc?: string
  width?: number
  height?: number
  /** Duration in milliseconds for audio/video media. */
  length?: number
  date?: Date
  hashes?: FileHash[]
  thumbnails?: FileThumbnail[]
}

export type EsfsCipher = typeof Namespaces.CIPHER_AES_128_GCM_NOPADDING | typeof Namespaces.CIPHER_AES_256_GCM_NOPADDING | (string & {})

export interface EncryptedFileSource {
  cipher: EsfsCipher
  /** Base64-encoded symmetric encryption key. */
  key: string
  /** Base64-encoded initialization vector (12 bytes for AES-GCM). */
  iv: string
  /** Optional XEP-0300 hashes of the encrypted ciphertext. */
  hashes?: FileHash[]
  /** Download URLs where the ciphertext is hosted (`<url-data target="..."/>`). */
  urls: string[]
}

export interface FileSharingAttachment {
  id?: string
  disposition?: "inline" | "attachment"
  file: FileMetadata
  /** Plaintext download URLs (`<url-data target="..."/>`). */
  urls: string[]
  /** XEP-0448 encrypted file sources. */
  encryptedSources: EncryptedFileSource[]
}

export interface EncryptEsfsOptions {
  cipher?: typeof Namespaces.CIPHER_AES_128_GCM_NOPADDING | typeof Namespaces.CIPHER_AES_256_GCM_NOPADDING
  /** Optional deterministic key (16 bytes for AES-128-GCM, 32 bytes for AES-256-GCM). */
  key?: Uint8Array
  /** Optional deterministic 12-byte IV. */
  iv?: Uint8Array
}

export interface EncryptedEsfsResult {
  ciphertext: Uint8Array<ArrayBuffer>
  cipher: EsfsCipher
  key: string
  iv: string
  plaintextHash: FileHash
  ciphertextHash: FileHash
}

const XMPP_HASH_TO_WEBCRYPTO: Record<string, HashAlgorithm> = {
  "sha-1": "SHA-1",
  "sha-256": "SHA-256",
  "sha-512": "SHA-512",
}

/** Build a XEP-0300 `<hash xmlns="urn:xmpp:hashes:2" algo="...">base64</hash>` element. */
export function fileHashElement(hash: FileHash): XmlElement {
  return h("hash", { xmlns: Namespaces.HASHES, algo: hash.algo }, hash.value)
}

/** Parse direct `<hash xmlns="urn:xmpp:hashes:2"/>` children from `parent`. */
export function parseFileHashes(parent: Element): FileHash[] {
  const hashes: FileHash[] = []
  for (const child of Array.from(parent.childNodes)) {
    if (!isElement(child) || child.tagName !== "hash" || child.getAttribute("xmlns") !== Namespaces.HASHES) {
      continue
    }
    const algo = child.getAttribute("algo")
    const value = child.textContent?.replace(/\s+/g, "")
    if (algo && value) {
      hashes.push({ algo, value })
    }
  }
  return hashes
}

/** Compute a XEP-0300 Base64-encoded cryptographic hash (`sha-256`, `sha-512`, or `sha-1`). */
export async function computeFileHash(bytes: Uint8Array, algo: "sha-256" | "sha-512" | "sha-1" = "sha-256"): Promise<FileHash> {
  const webAlgo = XMPP_HASH_TO_WEBCRYPTO[algo]
  const hashBytes = await digest(webAlgo, toArrayBufferBytes(bytes))
  return {
    algo,
    value: bytesToB64(hashBytes),
  }
}

/** Build a XEP-0446 `<file xmlns="urn:xmpp:file:metadata:0">` element. */
export function fileMetadataElement(file: FileMetadata): XmlElement {
  const children: XmlElement[] = []
  if (file.mediaType !== undefined) children.push(h("media-type", {}, file.mediaType))
  if (file.name !== undefined) children.push(h("name", {}, file.name))
  if (file.size !== undefined) children.push(h("size", {}, String(file.size)))
  if (file.desc !== undefined) children.push(h("desc", {}, file.desc))
  if (file.width !== undefined) children.push(h("width", {}, String(file.width)))
  if (file.height !== undefined) children.push(h("height", {}, String(file.height)))
  if (file.length !== undefined) children.push(h("length", {}, String(file.length)))
  if (file.date !== undefined) children.push(h("date", {}, file.date.toISOString()))
  if (file.hashes) {
    for (const hash of file.hashes) {
      children.push(fileHashElement(hash))
    }
  }
  if (file.thumbnails) {
    for (const thumb of file.thumbnails) {
      children.push(
        h("thumbnail", {
          xmlns: Namespaces.THUMBS,
          uri: thumb.uri,
          ...(thumb.mediaType !== undefined ? { "media-type": thumb.mediaType } : {}),
          ...(thumb.width !== undefined ? { width: String(thumb.width) } : {}),
          ...(thumb.height !== undefined ? { height: String(thumb.height) } : {}),
        })
      )
    }
  }
  return h("file", { xmlns: Namespaces.FILE_METADATA }, children.length > 0 ? children : undefined)
}

function parsePositiveInt(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined
  const num = Number.parseInt(raw.trim(), 10)
  return Number.isNaN(num) ? undefined : num
}

/** Parse a XEP-0446 `<file xmlns="urn:xmpp:file:metadata:0">` element. */
export function parseFileMetadata(element: Element): FileMetadata | undefined {
  const fileEl =
    element.tagName === "file" && element.getAttribute("xmlns") === Namespaces.FILE_METADATA
      ? element
      : findChildElement(element, "file", Namespaces.FILE_METADATA)
  if (!fileEl) {
    return undefined
  }

  const meta: FileMetadata = {}
  const hashes: FileHash[] = []
  const thumbnails: FileThumbnail[] = []

  for (const child of Array.from(fileEl.childNodes)) {
    if (!isElement(child)) continue
    const xmlns = child.getAttribute("xmlns")
    if (child.tagName === "hash" && xmlns === Namespaces.HASHES) {
      const algo = child.getAttribute("algo")
      const value = child.textContent?.replace(/\s+/g, "")
      if (algo && value) hashes.push({ algo, value })
      continue
    }
    if (child.tagName === "thumbnail" && xmlns === Namespaces.THUMBS) {
      const uri = child.getAttribute("uri")
      if (uri) {
        const mediaType = child.getAttribute("media-type") ?? undefined
        const width = parsePositiveInt(child.getAttribute("width"))
        const height = parsePositiveInt(child.getAttribute("height"))
        thumbnails.push({
          uri,
          ...(mediaType !== undefined ? { mediaType } : {}),
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
        })
      }
      continue
    }

    switch (child.tagName) {
      case "media-type":
        if (child.textContent) meta.mediaType = child.textContent.trim()
        break
      case "name":
        if (child.textContent) meta.name = child.textContent
        break
      case "size": {
        const size = parsePositiveInt(child.textContent)
        if (size !== undefined) meta.size = size
        break
      }
      case "desc":
        if (child.textContent !== null) meta.desc = child.textContent
        break
      case "width": {
        const width = parsePositiveInt(child.textContent)
        if (width !== undefined) meta.width = width
        break
      }
      case "height": {
        const height = parsePositiveInt(child.textContent)
        if (height !== undefined) meta.height = height
        break
      }
      case "length": {
        const length = parsePositiveInt(child.textContent)
        if (length !== undefined) meta.length = length
        break
      }
      case "date": {
        const text = child.textContent?.trim()
        if (text) {
          const parsed = new Date(text)
          if (!Number.isNaN(parsed.getTime())) {
            meta.date = parsed
          }
        }
        break
      }
    }
  }

  if (hashes.length > 0) meta.hashes = hashes
  if (thumbnails.length > 0) meta.thumbnails = thumbnails
  return meta
}

function buildEncryptedSourceElement(source: EncryptedFileSource): XmlElement {
  const children: XmlElement[] = [h("key", {}, source.key), h("iv", {}, source.iv)]
  if (source.hashes) {
    for (const hash of source.hashes) {
      children.push(fileHashElement(hash))
    }
  }
  if (source.urls.length > 0) {
    children.push(
      h(
        "sources",
        { xmlns: Namespaces.SFS },
        source.urls.map((target) => h("url-data", { xmlns: Namespaces.URL_DATA, target }))
      )
    )
  }
  return h("encrypted", { xmlns: Namespaces.ESFS, cipher: source.cipher }, children)
}

/**
 * Build a XEP-0447 `<file-sharing xmlns="urn:xmpp:sfs:0">` element containing XEP-0446 `<file/>`
 * metadata and plaintext `<url-data/>` and/or XEP-0448 `<encrypted/>` sources.
 */
export function fileSharingElement(attachment: {
  id?: string
  disposition?: "inline" | "attachment"
  file: FileMetadata
  urls?: string[]
  encryptedSources?: EncryptedFileSource[]
}): XmlElement {
  const children: XmlElement[] = [fileMetadataElement(attachment.file)]
  const sourceChildren: XmlElement[] = []

  if (attachment.urls) {
    for (const target of attachment.urls) {
      sourceChildren.push(h("url-data", { xmlns: Namespaces.URL_DATA, target }))
    }
  }
  if (attachment.encryptedSources) {
    for (const encrypted of attachment.encryptedSources) {
      sourceChildren.push(buildEncryptedSourceElement(encrypted))
    }
  }
  if (sourceChildren.length > 0) {
    children.push(h("sources", {}, sourceChildren))
  }

  return h(
    "file-sharing",
    {
      xmlns: Namespaces.SFS,
      ...(attachment.id !== undefined ? { id: attachment.id } : {}),
      ...(attachment.disposition !== undefined ? { disposition: attachment.disposition } : {}),
    },
    children
  )
}

function extractUrlDataTargets(sourcesEl: Element): string[] {
  const urls: string[] = []
  for (const child of Array.from(sourcesEl.childNodes)) {
    if (!isElement(child) || child.tagName !== "url-data" || child.getAttribute("xmlns") !== Namespaces.URL_DATA) {
      continue
    }
    const target = child.getAttribute("target")
    if (target) {
      urls.push(target)
    }
  }
  return urls
}

function parseEncryptedSource(encryptedEl: Element): EncryptedFileSource | undefined {
  const cipher = encryptedEl.getAttribute("cipher")
  if (!cipher) return undefined

  let key: string | undefined
  let iv: string | undefined
  const urls: string[] = []

  for (const child of Array.from(encryptedEl.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "key") {
      key = child.textContent?.replace(/\s+/g, "")
    } else if (child.tagName === "iv") {
      iv = child.textContent?.replace(/\s+/g, "")
    } else if (child.tagName === "sources") {
      urls.push(...extractUrlDataTargets(child))
    }
  }

  if (!key || !iv) return undefined
  const hashes = parseFileHashes(encryptedEl)

  return {
    cipher,
    key,
    iv,
    ...(hashes.length > 0 ? { hashes } : {}),
    urls,
  }
}

/**
 * Parse all XEP-0447 `<file-sharing xmlns="urn:xmpp:sfs:0">` attachments from a `<message>` stanza
 * (or parse a `<file-sharing>` element directly).
 */
export function parseFileSharing(element: Element): FileSharingAttachment[] {
  if (element.tagName === "message" && element.getAttribute("type") === "error") {
    return []
  }

  const sfsElements =
    element.tagName === "file-sharing" && element.getAttribute("xmlns") === Namespaces.SFS
      ? [element]
      : Array.from(element.childNodes).filter(
          (n): n is Element => isElement(n) && n.tagName === "file-sharing" && n.getAttribute("xmlns") === Namespaces.SFS
        )

  const attachments: FileSharingAttachment[] = []
  for (const sfsEl of sfsElements) {
    const file = parseFileMetadata(sfsEl)
    if (!file) continue

    const id = sfsEl.getAttribute("id") ?? undefined
    const rawDisposition = sfsEl.getAttribute("disposition")
    const disposition = rawDisposition === "inline" || rawDisposition === "attachment" ? rawDisposition : undefined

    const urls: string[] = []
    const encryptedSources: EncryptedFileSource[] = []

    const sourcesEl = findChildElement(sfsEl, "sources")
    if (sourcesEl) {
      urls.push(...extractUrlDataTargets(sourcesEl))
      for (const child of Array.from(sourcesEl.childNodes)) {
        if (isElement(child) && child.tagName === "encrypted" && child.getAttribute("xmlns") === Namespaces.ESFS) {
          const parsed = parseEncryptedSource(child)
          if (parsed) encryptedSources.push(parsed)
        }
      }
    }

    attachments.push({
      ...(id !== undefined ? { id } : {}),
      ...(disposition !== undefined ? { disposition } : {}),
      file,
      urls,
      encryptedSources,
    })
  }

  return attachments
}

function getExpectedKeyBytes(cipher: string): number {
  if (cipher === Namespaces.CIPHER_AES_128_GCM_NOPADDING) return 16
  if (cipher === Namespaces.CIPHER_AES_256_GCM_NOPADDING) return 32
  throw new Error(`Unsupported ESFS cipher: ${cipher}`)
}

/**
 * Encrypt file bytes using XEP-0448 AES-GCM (`aes-256-gcm-nopadding` by default or `aes-128-gcm-nopadding`).
 * Returns ciphertext, Base64 key/IV, and SHA-256 XEP-0300 hashes for both plaintext and ciphertext.
 */
export async function encryptFileForEsfs(plaintext: Uint8Array, options: EncryptEsfsOptions = {}): Promise<EncryptedEsfsResult> {
  const cipher = options.cipher ?? Namespaces.CIPHER_AES_256_GCM_NOPADDING
  const expectedKeyLen = getExpectedKeyBytes(cipher)
  const keyBytes = options.key ? toArrayBufferBytes(options.key) : await randomBytes(expectedKeyLen)
  if (keyBytes.byteLength !== expectedKeyLen) {
    throw new Error(`Expected ${expectedKeyLen}-byte key for ${cipher}, got ${keyBytes.byteLength}`)
  }
  const ivBytes = options.iv ? toArrayBufferBytes(options.iv) : await randomBytes(12)
  if (ivBytes.byteLength !== 12) {
    throw new Error(`Expected 12-byte IV for AES-GCM, got ${ivBytes.byteLength}`)
  }

  const webCrypto = await getCrypto()
  const cryptoKey = await webCrypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"])
  const plainBuf = toArrayBufferBytes(plaintext)
  const encryptedBuf = await webCrypto.subtle.encrypt({ name: "AES-GCM", iv: ivBytes, tagLength: 128 }, cryptoKey, plainBuf)
  const ciphertext = new Uint8Array(encryptedBuf)

  const [plaintextHash, ciphertextHash] = await Promise.all([computeFileHash(plainBuf, "sha-256"), computeFileHash(ciphertext, "sha-256")])

  return {
    ciphertext,
    cipher,
    key: bytesToB64(keyBytes),
    iv: bytesToB64(ivBytes),
    plaintextHash,
    ciphertextHash,
  }
}

/**
 * Decrypt ciphertext encrypted with XEP-0448 ESFS (AES-128-GCM / AES-256-GCM nopadding).
 * When `source.hashes` contains a supported hash algorithm (`sha-256`, `sha-512`, `sha-1`),
 * verifies ciphertext integrity before decrypting.
 */
export async function decryptEsfsFile(
  ciphertext: Uint8Array,
  source: Pick<EncryptedFileSource, "cipher" | "key" | "iv" | "hashes">
): Promise<Uint8Array<ArrayBuffer>> {
  const expectedKeyLen = getExpectedKeyBytes(source.cipher)
  const keyBytes = toArrayBufferBytes(b64ToBytes(source.key))
  if (keyBytes.byteLength !== expectedKeyLen) {
    throw new Error(`Expected ${expectedKeyLen}-byte key for ${source.cipher}, got ${keyBytes.byteLength}`)
  }
  const ivBytes = toArrayBufferBytes(b64ToBytes(source.iv))
  const cipherBuf = toArrayBufferBytes(ciphertext)

  if (source.hashes) {
    for (const hash of source.hashes) {
      const webAlgo = XMPP_HASH_TO_WEBCRYPTO[hash.algo]
      if (!webAlgo) continue
      const computed = await digest(webAlgo, cipherBuf)
      const expected = b64ToBytes(hash.value)
      if (!constantTimeEqual(computed, expected)) {
        throw new Error(`ESFS ciphertext ${hash.algo} hash mismatch`)
      }
    }
  }

  const webCrypto = await getCrypto()
  const cryptoKey = await webCrypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"])
  const decryptedBuf = await webCrypto.subtle.decrypt({ name: "AES-GCM", iv: ivBytes, tagLength: 128 }, cryptoKey, cipherBuf)
  return new Uint8Array(decryptedBuf)
}
