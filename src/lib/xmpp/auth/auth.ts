import { b64ToUtf8, utf8ToB64 } from "../../crypto/b64.js"
import { isElement } from "../../xml/parseXml.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { SASLError } from "../xmpp.errors.js"
import type { AuthData } from "./auth.models.js"
import { anonymousAuthChallenge, plainAuthChallenge, SASL_MECHANISM_PREFERENCE, xOauth2Challenge } from "./sasl.js"
import { createScramSession, type ScramDowngradeProtectionOptions, type ScramMechanism } from "./scram.js"
import { authResponseStanza, authStanza } from "./xmlAuthMessages.js"

type SaslReply = { type: "success"; data?: string } | { type: "challenge"; data: string }

function parseSaslReply(element: Element): SaslReply | null {
  if (!element || !isElement(element) || element.getAttribute("xmlns") !== Namespaces.SASL) {
    return null
  }

  if (element.tagName === "failure") {
    const condition = Array.from(element.childNodes).find((n): n is Element => isElement(n) && n.tagName !== "text")?.tagName
    throw new SASLError(condition)
  }
  if (element.tagName === "success") {
    return { type: "success", data: element.textContent ?? undefined }
  }
  if (element.tagName === "challenge") {
    return { type: "challenge", data: element.textContent ?? "" }
  }
  return null
}

export interface DoAuthOptions {
  /** XEP-0440 channel-binding types advertised by the server (for XEP-0474 verification). */
  channelBindings?: string[]
  /** Require XEP-0474 downgrade protection attribute on SCRAM challenges. */
  requireDowngradeProtection?: boolean
}

async function doScramAuth(
  xmpp: XMPPPluginAPI,
  mechanism: ScramMechanism,
  auth: AuthData,
  downgradeProtection?: ScramDowngradeProtectionOptions
): Promise<true> {
  const session = await createScramSession(mechanism, auth, undefined, downgradeProtection)
  const challengeReply = await xmpp.sendAsync(authStanza(mechanism, utf8ToB64(session.clientFirstMessage)), parseSaslReply)

  if (challengeReply.type !== "challenge") {
    throw new SASLError("unexpected-sasl-response")
  }

  const clientFinal = await session.processServerFirst(b64ToUtf8(challengeReply.data))
  const finalReply = await xmpp.sendAsync(authResponseStanza(utf8ToB64(clientFinal)), parseSaslReply)

  if (finalReply.type !== "success") {
    throw new SASLError("unexpected-sasl-response")
  }

  if (!finalReply.data) {
    throw new SASLError("missing-server-signature")
  }

  session.verifyServerFinal(b64ToUtf8(finalReply.data))
  return true
}

export async function doAuth(xmpp: XMPPPluginAPI, mechanisms: string[], auth: AuthData, options?: DoAuthOptions) {
  const wantsAnonymous = auth.anonymous === true || (!auth.authcid && !auth.pass)
  if (wantsAnonymous) {
    if (!mechanisms.includes("ANONYMOUS")) {
      throw new SASLError("no-supported-mechanism")
    }
    const reply = await xmpp.sendAsync(authStanza("ANONYMOUS", anonymousAuthChallenge(auth)), parseSaslReply)
    if (reply.type === "success") {
      return true
    }
    throw new SASLError("unexpected-sasl-response")
  }

  const singleStepMechanisms: Record<string, (data: AuthData) => string | undefined> = {
    PLAIN: plainAuthChallenge,
    "X-OAUTH2": xOauth2Challenge,
  }

  const selected = SASL_MECHANISM_PREFERENCE.find((m) => mechanisms.includes(m))
  if (!selected) {
    throw new SASLError("no-supported-mechanism")
  }

  if (selected === "SCRAM-SHA-256" || selected === "SCRAM-SHA-1") {
    return await doScramAuth(xmpp, selected, auth, {
      mechanisms,
      channelBindings: options?.channelBindings,
      requireDowngradeProtection: options?.requireDowngradeProtection,
    })
  }

  const authChallenge = singleStepMechanisms[selected]
  const reply = await xmpp.sendAsync(authStanza(selected, authChallenge(auth)), parseSaslReply)
  if (reply.type === "success") {
    return true
  }
  throw new SASLError("unexpected-sasl-response")
}
