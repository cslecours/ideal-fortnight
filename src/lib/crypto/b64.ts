const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder()

export function toB64(source: string) {
  return btoa(source)
}

export function fromB64(source: string) {
  return atob(source)
}

export function bytesToB64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return toB64(binary)
}

export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = fromB64(b64)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function utf8ToB64(source: string): string {
  return bytesToB64(utf8Encoder.encode(source))
}

export function b64ToUtf8(b64: string): string {
  return utf8Decoder.decode(b64ToBytes(b64))
}
