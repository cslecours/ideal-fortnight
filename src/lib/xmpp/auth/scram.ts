import { b64ToBytes, bytesToB64, utf8ToB64 } from "../../crypto/b64"
import { digest, type HashAlgorithm, hmac, pbkdf2, randomBytes } from "../../crypto/crypto.ponyfill"
import { SASLError } from "../xmpp.errors"
import type { AuthData } from "./auth.models"

export type ScramMechanism = "SCRAM-SHA-1" | "SCRAM-SHA-256"

const HASH_CONFIG: Record<ScramMechanism, { algorithm: HashAlgorithm; lengthBytes: number }> = {
  "SCRAM-SHA-1": { algorithm: "SHA-1", lengthBytes: 20 },
  "SCRAM-SHA-256": { algorithm: "SHA-256", lengthBytes: 32 },
}

const utf8Encoder = new TextEncoder()

function toUtf8Bytes(str: string): Uint8Array<ArrayBuffer> {
  const encoded = utf8Encoder.encode(str)
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength))
  copy.set(encoded)
  return copy
}

function escapeSaslName(name: string): string {
  return name.replaceAll("=", "=3D").replaceAll(",", "=2C")
}

function xorBytes(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(a.length))
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] ^ b[i]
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

function parseScramAttributes(message: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const part of message.split(",")) {
    const eqIndex = part.indexOf("=")
    if (eqIndex > 0) {
      const key = part.slice(0, eqIndex)
      const value = part.slice(eqIndex + 1)
      attrs[key] = value
    }
  }
  return attrs
}

export interface ScramSession {
  mechanism: ScramMechanism
  clientFirstMessage: string
  processServerFirst(serverFirstMessage: string): Promise<string>
  verifyServerFinal(serverFinalMessage: string): void
}

/**
 * RFC 5802 (SCRAM-SHA-1) & RFC 7677 (SCRAM-SHA-256) client state machine.
 */
export async function createScramSession(mechanism: ScramMechanism, auth: AuthData, nonceOverride?: string): Promise<ScramSession> {
  const { algorithm, lengthBytes } = HASH_CONFIG[mechanism]
  const clientNonce = nonceOverride ?? bytesToB64(await randomBytes(18))

  const authcid = auth.authcid ?? ""
  const pass = auth.pass ?? ""
  const includeAuthzid = !!auth.authzid && auth.authzid !== `${authcid}@${auth.domain}`
  const gs2Header = includeAuthzid && auth.authzid ? `n,a=${escapeSaslName(auth.authzid)},` : "n,,"
  const clientFirstMessageBare = `n=${escapeSaslName(authcid)},r=${clientNonce}`
  const clientFirstMessage = gs2Header + clientFirstMessageBare

  let expectedServerSignature: Uint8Array | undefined

  return {
    mechanism,
    clientFirstMessage,

    async processServerFirst(serverFirstMessage: string): Promise<string> {
      const attrs = parseScramAttributes(serverFirstMessage)
      const serverNonce = attrs.r
      const saltB64 = attrs.s
      const iterations = attrs.i ? Number.parseInt(attrs.i, 10) : Number.NaN

      if (!serverNonce?.startsWith(clientNonce) || serverNonce.length <= clientNonce.length) {
        throw new SASLError("invalid-server-nonce")
      }
      if (!saltB64 || !Number.isInteger(iterations) || iterations < 1) {
        throw new SASLError("invalid-server-challenge")
      }

      const salt = b64ToBytes(saltB64)
      const passwordBytes = toUtf8Bytes(pass.normalize("NFKC"))
      const saltedPassword = await pbkdf2(algorithm, passwordBytes, salt, iterations, lengthBytes)

      const clientKey = await hmac(algorithm, saltedPassword, toUtf8Bytes("Client Key"))
      const storedKey = await digest(algorithm, clientKey)

      const clientFinalMessageWithoutProof = `c=${utf8ToB64(gs2Header)},r=${serverNonce}`
      const authMessage = `${clientFirstMessageBare},${serverFirstMessage},${clientFinalMessageWithoutProof}`
      const authMessageBytes = toUtf8Bytes(authMessage)

      const clientSignature = await hmac(algorithm, storedKey, authMessageBytes)
      const clientProof = xorBytes(clientKey, clientSignature)

      const serverKey = await hmac(algorithm, saltedPassword, toUtf8Bytes("Server Key"))
      expectedServerSignature = await hmac(algorithm, serverKey, authMessageBytes)

      return `${clientFinalMessageWithoutProof},p=${bytesToB64(clientProof)}`
    },

    verifyServerFinal(serverFinalMessage: string): void {
      if (!expectedServerSignature) {
        throw new SASLError("unexpected-server-final")
      }
      const attrs = parseScramAttributes(serverFinalMessage)
      if (attrs.e) {
        throw new SASLError(attrs.e)
      }
      if (!attrs.v) {
        throw new SASLError("missing-server-signature")
      }
      const receivedSignature = b64ToBytes(attrs.v)
      if (!constantTimeEqual(receivedSignature, expectedServerSignature)) {
        throw new SASLError("server-signature-mismatch")
      }
    },
  }
}
