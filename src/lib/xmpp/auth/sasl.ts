import { utf8ToB64 } from "../../crypto/b64.js"
import type { AuthData } from "./auth.models.js"

export const SASL_MECHANISM_PREFERENCE = ["SCRAM-SHA-256", "SCRAM-SHA-1", "PLAIN", "X-OAUTH2"] as const

export function plainAuthChallenge({ authcid = "", authzid, domain, pass = "" }: AuthData) {
  // Only include authzid if it differs from authcid.
  // See: https://tools.ietf.org/html/rfc6120#section-6.3.8

  const authStr = [authzid !== `${authcid}@${domain}` ? authzid : "", authcid, pass].join("\u0000")
  return utf8ToB64(authStr)
}

export function xOauth2Challenge({ authzid = "", pass = "" }: AuthData) {
  const authStr = ["", authzid, pass].join("\u0000")
  return utf8ToB64(authStr)
}

/**
 * RFC 4505 SASL ANONYMOUS initial response. Returns undefined when no trace string is given
 * (producing an empty `<auth mechanism="ANONYMOUS"/>`), or base64-encoded trace info otherwise.
 */
export function anonymousAuthChallenge({ trace }: AuthData): string | undefined {
  return trace ? utf8ToB64(trace) : undefined
}
