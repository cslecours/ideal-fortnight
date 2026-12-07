import { bytesToB64 } from "./b64.js"

const utf8Encoder = new TextEncoder()

export async function getCrypto(): Promise<Crypto> {
  if (typeof globalThis.crypto !== "undefined") {
    return globalThis.crypto
  }
  const nodeCryptoModule = "node:crypto"
  const nodeCrypto = await import(/* @vite-ignore */ nodeCryptoModule)
  return nodeCrypto.webcrypto as Crypto
}

export function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

export function toUtf8Bytes(str: string): Uint8Array<ArrayBuffer> {
  return toArrayBufferBytes(utf8Encoder.encode(str))
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false
  }
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

export const ab2str = (arraybuffer: ArrayBuffer): string => bytesToB64(new Uint8Array(arraybuffer))

export type HashAlgorithm = "SHA-1" | "SHA-256" | "SHA-512"

export const sha1 = async (str: string) => {
  const webCrypto = await getCrypto()
  return ab2str(await webCrypto.subtle.digest("SHA-1", toUtf8Bytes(str)))
}

export async function sha1Hex(bytes: Uint8Array): Promise<string> {
  const hashBytes = await digest("SHA-1", toArrayBufferBytes(bytes))
  let hex = ""
  for (const byte of hashBytes) {
    hex += byte.toString(16).padStart(2, "0")
  }
  return hex
}

export async function digest(algorithm: HashAlgorithm, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const webCrypto = await getCrypto()
  const hash = await webCrypto.subtle.digest(algorithm, data)
  return new Uint8Array(hash)
}

export async function hmac(
  algorithm: HashAlgorithm,
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  const webCrypto = await getCrypto()
  const key = await webCrypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: algorithm }, false, ["sign"])
  const signature = await webCrypto.subtle.sign("HMAC", key, data)
  return new Uint8Array(signature)
}

export async function pbkdf2(
  algorithm: HashAlgorithm,
  password: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  lengthBytes: number
): Promise<Uint8Array<ArrayBuffer>> {
  const webCrypto = await getCrypto()
  const baseKey = await webCrypto.subtle.importKey("raw", password, "PBKDF2", false, ["deriveBits"])
  const derived = await webCrypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: algorithm }, baseKey, lengthBytes * 8)
  return new Uint8Array(derived)
}

export async function randomBytes(length: number): Promise<Uint8Array<ArrayBuffer>> {
  const webCrypto = await getCrypto()
  const bytes = new Uint8Array(new ArrayBuffer(length))
  webCrypto.getRandomValues(bytes)
  return bytes
}
