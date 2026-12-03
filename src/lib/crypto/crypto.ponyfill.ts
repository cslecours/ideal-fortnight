export async function getCrypto(): Promise<Crypto> {
  if (typeof globalThis.crypto !== "undefined") {
    return globalThis.crypto
  }
  const nodeCryptoModule = "node:crypto"
  const nodeCrypto = await import(/* @vite-ignore */ nodeCryptoModule)
  return nodeCrypto.webcrypto as Crypto
}

function str2ab(str: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(str)
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength))
  copy.set(encoded)
  return copy
}

// https://github.com/niklasvh/base64-arraybuffer
const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
export const ab2str = (arraybuffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(arraybuffer)
  const len = bytes.length
  let base64 = ""

  for (let i = 0; i < len; i += 3) {
    base64 += chars[bytes[i] >> 2]
    base64 += chars[((bytes[i] & 3) << 4) | (bytes[i + 1] >> 4)]
    base64 += chars[((bytes[i + 1] & 15) << 2) | (bytes[i + 2] >> 6)]
    base64 += chars[bytes[i + 2] & 63]
  }

  if (len % 3 === 2) {
    base64 = `${base64.substring(0, base64.length - 1)}=`
  } else if (len % 3 === 1) {
    base64 = `${base64.substring(0, base64.length - 2)}==`
  }

  return base64
}

export type HashAlgorithm = "SHA-1" | "SHA-256"

export const sha1 = async (str: string) => {
  const webCrypto = await getCrypto()
  return ab2str(await webCrypto.subtle.digest("SHA-1", str2ab(str)))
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
