import { getCrypto, randomBytes } from "../../crypto/crypto.ponyfill"
import type { OmemoKeyPair, OmemoPreKeyRecord, OmemoSignedPreKeyRecord, OmemoStore } from "./OmemoStore"
import type { OmemoBundle } from "./omemoElements"

// XEP-0384 §4.3 OMEMO 2 Payload Encryption (HKDF-SHA-256 + AES-256-CBC + HMAC-SHA-256)
// + Pluggable OmemoCryptoEngine interface & built-in WebCrypto (X25519 / Ed25519 / AES-GCM) engine.

const utf8Encoder = new TextEncoder()
const OMEMO_PAYLOAD_INFO = toArrayBufferBytes(utf8Encoder.encode("OMEMO Payload"))
const OMEMO_PAYLOAD_SALT = new Uint8Array(new ArrayBuffer(32))
const KEX_HKDF_INFO = toArrayBufferBytes(utf8Encoder.encode("OMEMO2-WebCrypto-KEX"))
const KEX_HKDF_SALT = new Uint8Array(new ArrayBuffer(32))

function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false
  }
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

async function hkdfSha256(
  ikm: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  lengthBytes: number
): Promise<Uint8Array<ArrayBuffer>> {
  const webCrypto = await getCrypto()
  const baseKey = await webCrypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"])
  const bits = await webCrypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, baseKey, lengthBytes * 8)
  return new Uint8Array(bits)
}

/**
 * XEP-0384 §4.3 payload encryption:
 * Derives 32-byte AES-256-CBC key, 32-byte HMAC-SHA-256 auth key, and 16-byte IV from a random
 * 32-byte message key using HKDF-SHA-256 ("OMEMO Payload"), encrypts plaintext, and returns
 * `{ ciphertext, keyAndTag }` where `keyAndTag` is `messageKey (32B) || truncatedHmac (16B)`.
 */
export async function encryptOmemoPayload(plaintext: Uint8Array): Promise<{
  ciphertext: Uint8Array
  keyAndTag: Uint8Array
}> {
  const webCrypto = await getCrypto()
  const messageKey = await randomBytes(32)
  const derived = await hkdfSha256(messageKey, OMEMO_PAYLOAD_SALT, OMEMO_PAYLOAD_INFO, 80)

  const encKeyBytes = toArrayBufferBytes(derived.subarray(0, 32))
  const authKeyBytes = toArrayBufferBytes(derived.subarray(32, 64))
  const iv = toArrayBufferBytes(derived.subarray(64, 80))

  const aesKey = await webCrypto.subtle.importKey("raw", encKeyBytes, { name: "AES-CBC" }, false, ["encrypt"])
  const ciphertext = new Uint8Array(await webCrypto.subtle.encrypt({ name: "AES-CBC", iv }, aesKey, toArrayBufferBytes(plaintext)))

  const hmacKey = await webCrypto.subtle.importKey("raw", authKeyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const fullTag = new Uint8Array(await webCrypto.subtle.sign("HMAC", hmacKey, ciphertext))
  const truncatedTag = fullTag.subarray(0, 16)

  return {
    ciphertext,
    keyAndTag: concatBytes(messageKey, truncatedTag),
  }
}

/**
 * XEP-0384 §4.3 payload decryption and constant-time HMAC-SHA-256 verification.
 */
export async function decryptOmemoPayload(ciphertext: Uint8Array, keyAndTag: Uint8Array): Promise<Uint8Array> {
  if (keyAndTag.byteLength !== 48) {
    throw new Error(`Invalid OMEMO key+tag length: expected 48 bytes, got ${keyAndTag.byteLength}`)
  }

  const webCrypto = await getCrypto()
  const messageKey = toArrayBufferBytes(keyAndTag.subarray(0, 32))
  const expectedTag = keyAndTag.subarray(32, 48)
  const derived = await hkdfSha256(messageKey, OMEMO_PAYLOAD_SALT, OMEMO_PAYLOAD_INFO, 80)

  const encKeyBytes = toArrayBufferBytes(derived.subarray(0, 32))
  const authKeyBytes = toArrayBufferBytes(derived.subarray(32, 64))
  const iv = toArrayBufferBytes(derived.subarray(64, 80))

  const cipherBuf = toArrayBufferBytes(ciphertext)
  const hmacKey = await webCrypto.subtle.importKey("raw", authKeyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const computedFullTag = new Uint8Array(await webCrypto.subtle.sign("HMAC", hmacKey, cipherBuf))
  const computedTag = computedFullTag.subarray(0, 16)

  if (!constantTimeEqual(computedTag, expectedTag)) {
    throw new Error("OMEMO payload authentication failed (HMAC mismatch)")
  }

  const aesKey = await webCrypto.subtle.importKey("raw", encKeyBytes, { name: "AES-CBC" }, false, ["decrypt"])
  const plaintext = await webCrypto.subtle.decrypt({ name: "AES-CBC", iv }, aesKey, cipherBuf)
  return new Uint8Array(plaintext)
}

export interface GeneratedDeviceMaterial {
  identityKeyPair: OmemoKeyPair
  signedPreKey: OmemoSignedPreKeyRecord
  preKeys: OmemoPreKeyRecord[]
}

export interface EncryptForDeviceParams {
  store: OmemoStore
  remoteBareJid: string
  remoteDeviceId: number
  remoteBundle?: OmemoBundle
  plaintextKey: Uint8Array
}

export interface DecryptFromDeviceParams {
  store: OmemoStore
  senderBareJid: string
  senderDeviceId: number
  kex: boolean
  encryptedKey: Uint8Array
}

/**
 * Pluggable cryptographic session backend for `OmemoPlugin`.
 * Applications needing wire-compatible Signal Double Ratchet interop with third-party OMEMO 2
 * clients can provide an adapter backed by an audited libsignal/Signal Protocol library.
 */
export interface OmemoCryptoEngine {
  generateDeviceMaterial(preKeyCount: number): Promise<GeneratedDeviceMaterial>
  encryptForDevice(params: EncryptForDeviceParams): Promise<{ kex: boolean; data: Uint8Array }>
  decryptFromDevice(params: DecryptFromDeviceParams): Promise<Uint8Array>
}

const WEBCRYPTO_KEX_VERSION = 1

/**
 * Default zero-dependency `OmemoCryptoEngine` built exclusively on standard WebCrypto primitives
 * (`Ed25519` for identity & SPK signatures, `X25519` for Diffie-Hellman key agreement,
 * `HKDF-SHA-256`, and `AES-256-GCM`). Does not roll any custom elliptic-curve arithmetic.
 *
 * Note: For full Signal Double Ratchet wire interoperability with third-party OMEMO 2 clients,
 * pass an audited libsignal `OmemoCryptoEngine` implementation to `OmemoPlugin`.
 */
export class WebCryptoOmemoEngine implements OmemoCryptoEngine {
  async generateDeviceMaterial(preKeyCount: number): Promise<GeneratedDeviceMaterial> {
    const webCrypto = await getCrypto()

    const ikPair = (await webCrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair
    const ikPub = new Uint8Array(await webCrypto.subtle.exportKey("raw", ikPair.publicKey))
    const ikPriv = new Uint8Array(await webCrypto.subtle.exportKey("pkcs8", ikPair.privateKey))

    const spkPair = (await webCrypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair
    const spkPub = new Uint8Array(await webCrypto.subtle.exportKey("raw", spkPair.publicKey))
    const spkPriv = new Uint8Array(await webCrypto.subtle.exportKey("pkcs8", spkPair.privateKey))
    const spkSignature = new Uint8Array(await webCrypto.subtle.sign("Ed25519", ikPair.privateKey, spkPub))

    const preKeys: OmemoPreKeyRecord[] = []
    for (let i = 1; i <= preKeyCount; i++) {
      const pkPair = (await webCrypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair
      const pkPub = new Uint8Array(await webCrypto.subtle.exportKey("raw", pkPair.publicKey))
      const pkPriv = new Uint8Array(await webCrypto.subtle.exportKey("pkcs8", pkPair.privateKey))
      preKeys.push({ id: i, keyPair: { publicKey: pkPub, privateKey: pkPriv } })
    }

    return {
      identityKeyPair: { publicKey: ikPub, privateKey: ikPriv },
      signedPreKey: {
        id: 1,
        keyPair: { publicKey: spkPub, privateKey: spkPriv },
        signature: spkSignature,
        timestamp: Date.now(),
      },
      preKeys,
    }
  }

  async encryptForDevice(params: EncryptForDeviceParams): Promise<{ kex: boolean; data: Uint8Array }> {
    const { remoteBundle, plaintextKey } = params
    if (!remoteBundle) {
      throw new Error(`Missing OMEMO bundle for ${params.remoteBareJid}:${params.remoteDeviceId}`)
    }

    const webCrypto = await getCrypto()

    // Verify signed prekey signature using remote Ed25519 identity key
    const remoteIk = await webCrypto.subtle.importKey(
      "raw",
      toArrayBufferBytes(remoteBundle.identityKeyPublic),
      { name: "Ed25519" },
      false,
      ["verify"]
    )
    const validSig = await webCrypto.subtle.verify(
      "Ed25519",
      remoteIk,
      toArrayBufferBytes(remoteBundle.signedPreKeySignature),
      toArrayBufferBytes(remoteBundle.signedPreKeyPublic)
    )
    if (!validSig) {
      throw new Error(`Invalid signed prekey signature for ${params.remoteBareJid}:${params.remoteDeviceId}`)
    }

    const ephemeral = (await webCrypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair
    const ekPub = new Uint8Array(await webCrypto.subtle.exportKey("raw", ephemeral.publicKey))

    const remoteSpk = await webCrypto.subtle.importKey(
      "raw",
      toArrayBufferBytes(remoteBundle.signedPreKeyPublic),
      { name: "X25519" },
      false,
      []
    )
    const dh1 = new Uint8Array(await webCrypto.subtle.deriveBits({ name: "X25519", public: remoteSpk }, ephemeral.privateKey, 256))

    let opkId = 0
    let ikm: Uint8Array<ArrayBuffer> = toArrayBufferBytes(dh1)
    if (remoteBundle.preKeys.length > 0) {
      const chosen = remoteBundle.preKeys[0]
      opkId = chosen.id
      const remoteOpk = await webCrypto.subtle.importKey("raw", toArrayBufferBytes(chosen.publicKey), { name: "X25519" }, false, [])
      const dh2 = new Uint8Array(await webCrypto.subtle.deriveBits({ name: "X25519", public: remoteOpk }, ephemeral.privateKey, 256))
      ikm = concatBytes(dh1, dh2)
    }

    const wrapKeyBytes = await hkdfSha256(ikm, KEX_HKDF_SALT, KEX_HKDF_INFO, 32)
    const iv = await randomBytes(12)
    const wrapKey = await webCrypto.subtle.importKey("raw", wrapKeyBytes, { name: "AES-GCM" }, false, ["encrypt"])
    const encrypted = new Uint8Array(await webCrypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, toArrayBufferBytes(plaintextKey)))

    const header = new Uint8Array(new ArrayBuffer(9))
    const view = new DataView(header.buffer)
    view.setUint8(0, WEBCRYPTO_KEX_VERSION)
    view.setUint32(1, remoteBundle.signedPreKeyId, false)
    view.setUint32(5, opkId, false)

    await params.store.saveSession({
      remoteBareJid: params.remoteBareJid,
      remoteDeviceId: params.remoteDeviceId,
      state: remoteBundle.identityKeyPublic,
      updatedAt: Date.now(),
    })

    return {
      kex: true,
      data: concatBytes(header, ekPub, iv, encrypted),
    }
  }

  async decryptFromDevice(params: DecryptFromDeviceParams): Promise<Uint8Array> {
    const { store, encryptedKey } = params
    if (encryptedKey.byteLength < 9 + 32 + 12 + 16) {
      throw new Error("Encrypted OMEMO key payload is too short")
    }

    const view = new DataView(encryptedKey.buffer, encryptedKey.byteOffset, 9)
    const version = view.getUint8(0)
    if (version !== WEBCRYPTO_KEX_VERSION) {
      throw new Error(`Unsupported WebCrypto OMEMO key version: ${version}`)
    }
    const spkId = view.getUint32(1, false)
    const opkId = view.getUint32(5, false)
    const ekPubBytes = encryptedKey.subarray(9, 41)
    const iv = toArrayBufferBytes(encryptedKey.subarray(41, 53))
    const ciphertext = toArrayBufferBytes(encryptedKey.subarray(53))

    const spkRecord = await store.getSignedPreKey(spkId)
    if (!spkRecord) {
      throw new Error(`Unknown local signed prekey id: ${spkId}`)
    }

    const webCrypto = await getCrypto()
    const remoteEk = await webCrypto.subtle.importKey("raw", toArrayBufferBytes(ekPubBytes), { name: "X25519" }, false, [])
    const localSpkPriv = await webCrypto.subtle.importKey(
      "pkcs8",
      toArrayBufferBytes(spkRecord.keyPair.privateKey),
      { name: "X25519" },
      false,
      ["deriveBits"]
    )
    const dh1 = new Uint8Array(await webCrypto.subtle.deriveBits({ name: "X25519", public: remoteEk }, localSpkPriv, 256))

    let ikm: Uint8Array<ArrayBuffer> = toArrayBufferBytes(dh1)
    if (opkId > 0) {
      const opkRecord = await store.getPreKey(opkId)
      if (!opkRecord) {
        throw new Error(`Unknown or already-consumed local one-time prekey id: ${opkId}`)
      }
      const localOpkPriv = await webCrypto.subtle.importKey(
        "pkcs8",
        toArrayBufferBytes(opkRecord.keyPair.privateKey),
        { name: "X25519" },
        false,
        ["deriveBits"]
      )
      const dh2 = new Uint8Array(await webCrypto.subtle.deriveBits({ name: "X25519", public: remoteEk }, localOpkPriv, 256))
      ikm = concatBytes(dh1, dh2)
      await store.removePreKey(opkId)
    }

    const wrapKeyBytes = await hkdfSha256(ikm, KEX_HKDF_SALT, KEX_HKDF_INFO, 32)
    const wrapKey = await webCrypto.subtle.importKey("raw", wrapKeyBytes, { name: "AES-GCM" }, false, ["decrypt"])
    const decrypted = await webCrypto.subtle.decrypt({ name: "AES-GCM", iv }, wrapKey, ciphertext)
    return new Uint8Array(decrypted)
  }
}
