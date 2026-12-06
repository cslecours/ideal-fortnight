import { b64ToBytes, b64ToUtf8, bytesToB64, utf8ToB64 } from "../../crypto/b64"
import { type HashAlgorithm, hmac } from "../../crypto/crypto.ponyfill"
import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { Namespaces } from "../namespaces"
import { enableCarbon } from "../plugins/CarbonsPlugin"
import { csiInactiveElement } from "../plugins/ClientStatePlugin"
import { parseSmEnabled, resumeStream, type StreamManagementContext } from "../plugins/StreamManagementPlugin"
import type { featureDetection } from "../stream/featureDetection"
import type { XMPPPluginAPI } from "../XMPP.api"
import { SASLError } from "../xmpp.errors"
import type { AuthData } from "./auth.models"
import { anonymousAuthChallenge, plainAuthChallenge, xOauth2Challenge } from "./sasl"
import { createScramSession, type ScramMechanism } from "./scram"

// XEP-0388: Extensible SASL Profile (SASL 2) — https://xmpp.org/extensions/xep-0388.html
// XEP-0386: Bind 2 — https://xmpp.org/extensions/xep-0386.html
// XEP-0484: Fast Authentication Streamlining Tokens (FAST) — https://xmpp.org/extensions/xep-0484.html

export type FastMechanism = "HT-SHA-256-NONE" | "HT-SHA-1-NONE"

const FAST_MECHANISM_PREFERENCE: readonly FastMechanism[] = ["HT-SHA-256-NONE", "HT-SHA-1-NONE"]
const SASL2_MECHANISM_PREFERENCE = ["SCRAM-SHA-256", "SCRAM-SHA-1", "PLAIN", "X-OAUTH2"] as const

const FAST_HASH_ALGORITHM: Record<FastMechanism, HashAlgorithm> = {
  "HT-SHA-256-NONE": "SHA-256",
  "HT-SHA-1-NONE": "SHA-1",
}

const utf8Encoder = new TextEncoder()

function toUtf8Bytes(str: string): Uint8Array<ArrayBuffer> {
  const encoded = utf8Encoder.encode(str)
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength))
  copy.set(encoded)
  return copy
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(a.byteLength + b.byteLength))
  out.set(a, 0)
  out.set(b, a.byteLength)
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

export interface Sasl2InlineCapabilities {
  bind2: boolean
  bind2Features: string[]
  sm: boolean
  fastMechanisms: string[]
}

export interface Sasl2FeatureInfo {
  mechanisms: string[]
  inline: Sasl2InlineCapabilities
}

export interface UserAgentInfo {
  /** Stable UUID identifying this client installation (required by Bind 2 and FAST). */
  id: string
  software?: string
  device?: string
}

export interface FastToken {
  token: string
  mechanism: FastMechanism
  expiry?: string
  /** Optional replay counter incremented per FAST authentication attempt. */
  count?: number
}

export interface Bind2InlineOptions {
  /** Optional client tag (`<tag>...</tag>`) used by the server to construct the resource. */
  tag?: string
  /** Request inline Stream Management enablement (`<enable xmlns="urn:xmpp:sm:3"/>`). */
  enableSm?: boolean | { resume?: boolean }
  /** Request inline Message Carbons enablement (`<enable xmlns="urn:xmpp:carbons:2"/>`). */
  enableCarbons?: boolean
  /** Request initial CSI state (`"inactive"` sends `<inactive xmlns="urn:xmpp:csi:0"/>`). */
  initialCsiState?: "active" | "inactive"
  /** Additional inline child elements inside `<bind xmlns="urn:xmpp:bind:0">`. */
  extraElements?: XmlElement[]
}

export interface Sasl2Options {
  userAgent?: UserAgentInfo
  /** Enable Bind 2 inline binding (default: true when server supports Bind 2 and not resuming SM). */
  bind2?: boolean | Bind2InlineOptions
  /** Attempt inline Stream Management resumption via `<resume xmlns="urn:xmpp:sm:3"/>`. */
  resumeSm?: { h: number | string; previd: string }
  /** Previously issued XEP-0484 FAST token for single-round-trip re-authentication. */
  fastToken?: FastToken
  /** Request a new XEP-0484 FAST token during authentication (default: false). */
  requestFastToken?: boolean
  /** Mark the current FAST token as invalidated when authenticating with it. */
  invalidateFastToken?: boolean
  /** XEP-0440 channel-binding types advertised by the server (for XEP-0474 verification). */
  channelBindings?: string[]
  /** Require XEP-0474 downgrade protection on SCRAM challenges. */
  requireDowngradeProtection?: boolean
  /** Callback invoked when the server issues a new FAST token in `<success>`. */
  onFastToken?: (token: FastToken) => void
}

export interface Sasl2Result {
  authorizationIdentifier?: string
  bound: boolean
  jid?: string
  smEnabled?: StreamManagementContext
  smResumed?: { previd: string; h: number }
  carbonsEnabled: boolean
  csiInactive: boolean
  fastToken?: FastToken
  rawSuccess: Element
}

/**
 * Inspect parsed `<stream:features>` for an `<authentication xmlns="urn:xmpp:sasl:2">` feature
 * along with its `<inline>` Bind 2, Stream Management, and FAST capabilities.
 */
export function parseSasl2Feature(features: ReturnType<typeof featureDetection> | undefined): Sasl2FeatureInfo | undefined {
  if (!features) {
    return undefined
  }
  const authFeature = features.find((f) => f.name === "authentication" && f.xmlns === Namespaces.SASL2)
  if (!authFeature) {
    return undefined
  }

  const children = authFeature.value.filter(isElement)
  const mechanisms = children
    .filter((el) => el.tagName === "mechanism")
    .map((el) => el.textContent?.trim() ?? "")
    .filter(Boolean)

  let bind2 = false
  const bind2Features: string[] = []
  let sm = false
  const fastMechanisms: string[] = []

  const inlineEl = children.find((el) => el.tagName === "inline")
  if (inlineEl) {
    for (const inlineChild of Array.from(inlineEl.childNodes).filter(isElement)) {
      const childXmlns = inlineChild.getAttribute("xmlns")
      if (inlineChild.tagName === "bind" && childXmlns === Namespaces.BIND2) {
        bind2 = true
        const bindInline = Array.from(inlineChild.childNodes).find((n): n is Element => isElement(n) && n.tagName === "inline")
        if (bindInline) {
          for (const feat of Array.from(bindInline.childNodes).filter(isElement)) {
            if (feat.tagName === "feature") {
              const v = feat.getAttribute("var")
              if (v) bind2Features.push(v)
            }
          }
        }
      } else if (inlineChild.tagName === "sm" && childXmlns === Namespaces.SM) {
        sm = true
      } else if (inlineChild.tagName === "fast" && childXmlns === Namespaces.FAST) {
        for (const mech of Array.from(inlineChild.childNodes).filter(isElement)) {
          if (mech.tagName === "mechanism" && mech.textContent?.trim()) {
            fastMechanisms.push(mech.textContent.trim())
          }
        }
      }
    }
  }

  return {
    mechanisms,
    inline: { bind2, bind2Features, sm, fastMechanisms },
  }
}

/**
 * Compute the Base64-encoded SASL Hashed Token (`HT-*-NONE`) initiator response:
 * `UTF-8(authcid) || 0x00 || HMAC(UTF-8(token), "Initiator")`.
 */
export async function computeHtInitialResponse(mechanism: FastMechanism, authcid: string, token: string): Promise<string> {
  const algorithm = FAST_HASH_ALGORITHM[mechanism]
  const initiatorMac = await hmac(algorithm, toUtf8Bytes(token), toUtf8Bytes("Initiator"))
  const prefix = concatBytes(toUtf8Bytes(authcid), new Uint8Array([0x00]))
  return bytesToB64(concatBytes(prefix, initiatorMac))
}

/**
 * Verify the Base64-encoded SASL Hashed Token (`HT-*-NONE`) responder confirmation:
 * `HMAC(UTF-8(token), "Responder")`.
 */
export async function verifyHtResponderData(mechanism: FastMechanism, token: string, responderB64: string): Promise<void> {
  const algorithm = FAST_HASH_ALGORITHM[mechanism]
  let received: Uint8Array
  try {
    received = b64ToBytes(responderB64)
  } catch {
    throw new SASLError("invalid-responder-hmac")
  }
  const expected = await hmac(algorithm, toUtf8Bytes(token), toUtf8Bytes("Responder"))
  if (!constantTimeEqual(received, expected)) {
    throw new SASLError("responder-hmac-mismatch")
  }
}

export function sasl2ResponseStanza(responseB64: string): XmlElement {
  return h("response", { xmlns: Namespaces.SASL2 }, responseB64)
}

export function sasl2AbortStanza(): XmlElement {
  return h("abort", { xmlns: Namespaces.SASL2 })
}

function buildUserAgentElement(userAgent: UserAgentInfo): XmlElement {
  const children: XmlElement[] = []
  if (userAgent.software) {
    children.push(h("software", {}, userAgent.software))
  }
  if (userAgent.device) {
    children.push(h("device", {}, userAgent.device))
  }
  return h("user-agent", { id: userAgent.id }, children.length > 0 ? children : undefined)
}

function buildBind2Element(
  bind2Opts: Bind2InlineOptions,
  advertisedBindFeatures: string[]
): {
  element: XmlElement
  requestedCarbons: boolean
  requestedCsiInactive: boolean
} {
  const children: XmlElement[] = []
  let requestedCarbons = false
  let requestedCsiInactive = false

  if (bind2Opts.tag) {
    children.push(h("tag", {}, bind2Opts.tag))
  }

  const supportsFeature = (ns: string) => advertisedBindFeatures.length === 0 || advertisedBindFeatures.includes(ns)

  if (bind2Opts.enableSm && supportsFeature(Namespaces.SM)) {
    const wantResume = typeof bind2Opts.enableSm === "object" ? (bind2Opts.enableSm.resume ?? true) : true
    children.push(h("enable", { xmlns: Namespaces.SM, resume: wantResume ? "true" : undefined }))
  }

  if (bind2Opts.enableCarbons && supportsFeature(Namespaces.CARBONS)) {
    children.push(enableCarbon())
    requestedCarbons = true
  }

  if (bind2Opts.initialCsiState === "inactive" && supportsFeature(Namespaces.CSI)) {
    children.push(csiInactiveElement())
    requestedCsiInactive = true
  }

  if (bind2Opts.extraElements) {
    children.push(...bind2Opts.extraElements)
  }

  return {
    element: h("bind", { xmlns: Namespaces.BIND2 }, children.length > 0 ? children : undefined),
    requestedCarbons,
    requestedCsiInactive,
  }
}

type Sasl2Reply = { type: "challenge"; data: string } | { type: "success"; element: Element } | { type: "continue"; element: Element }

function parseSasl2Reply(element: Element): Sasl2Reply | null {
  if (!element || !isElement(element) || element.getAttribute("xmlns") !== Namespaces.SASL2) {
    return null
  }

  if (element.tagName === "failure") {
    const condition = Array.from(element.childNodes).find(
      (n): n is Element => isElement(n) && n.getAttribute("xmlns") === Namespaces.SASL && n.tagName !== "text"
    )?.tagName
    throw new SASLError(condition)
  }
  if (element.tagName === "challenge") {
    return { type: "challenge", data: element.textContent ?? "" }
  }
  if (element.tagName === "success") {
    return { type: "success", element }
  }
  if (element.tagName === "continue") {
    return { type: "continue", element }
  }
  return null
}

function parseSasl2Success(
  successEl: Element,
  requested: {
    requestedCarbons: boolean
    requestedCsiInactive: boolean
    requestedFastMechanism?: FastMechanism
  }
): Sasl2Result {
  const children = Array.from(successEl.childNodes).filter(isElement)
  const authzId = children.find((el) => el.tagName === "authorization-identifier")?.textContent?.trim() || undefined

  let bound = false
  let smEnabled: StreamManagementContext | undefined
  let smResumed: { previd: string; h: number } | undefined
  let carbonsEnabled = false
  let csiInactive = false
  let fastToken: FastToken | undefined

  const boundEl = children.find((el) => el.tagName === "bound" && el.getAttribute("xmlns") === Namespaces.BIND2)
  if (boundEl) {
    bound = true
    const boundChildren = Array.from(boundEl.childNodes).filter(isElement)
    const enabledEl = boundChildren.find((el) => el.tagName === "enabled" && el.getAttribute("xmlns") === Namespaces.SM)
    if (enabledEl) {
      smEnabled = parseSmEnabled(enabledEl)
    }
    const carbonsFailed = boundChildren.some((el) => el.tagName === "failed" && el.getAttribute("xmlns") === Namespaces.CARBONS)
    if (requested.requestedCarbons && !carbonsFailed) {
      carbonsEnabled = true
    }
    if (requested.requestedCsiInactive) {
      csiInactive = true
    }
  }

  const resumedEl = children.find((el) => el.tagName === "resumed" && el.getAttribute("xmlns") === Namespaces.SM)
  if (resumedEl) {
    const previd = resumedEl.getAttribute("previd") ?? ""
    const hAttr = resumedEl.getAttribute("h")
    const parsedH = hAttr !== null ? Number.parseInt(hAttr, 10) : 0
    smResumed = {
      previd,
      h: Number.isNaN(parsedH) ? 0 : parsedH >>> 0,
    }
  }

  const tokenEl = children.find((el) => el.tagName === "token" && el.getAttribute("xmlns") === Namespaces.FAST)
  if (tokenEl) {
    const tokenValue = tokenEl.getAttribute("token")
    if (tokenValue && requested.requestedFastMechanism) {
      fastToken = {
        token: tokenValue,
        mechanism: requested.requestedFastMechanism,
        expiry: tokenEl.getAttribute("expiry") ?? undefined,
        count: 0,
      }
    }
  }

  return {
    authorizationIdentifier: authzId,
    bound,
    jid: authzId,
    ...(smEnabled ? { smEnabled } : {}),
    ...(smResumed ? { smResumed } : {}),
    carbonsEnabled,
    csiInactive,
    ...(fastToken ? { fastToken } : {}),
    rawSuccess: successEl,
  }
}

/**
 * Execute XEP-0388 (SASL 2) authentication with optional XEP-0386 (Bind 2) inline session setup
 * and XEP-0484 (FAST) token authentication / issuance.
 */
export async function doSasl2Auth(
  xmpp: XMPPPluginAPI,
  sasl2Feature: Sasl2FeatureInfo,
  auth: AuthData,
  options: Sasl2Options = {}
): Promise<Sasl2Result> {
  const wantsAnonymous = auth.anonymous === true || (!auth.authcid && !auth.pass && !options.fastToken)
  const canUseFast =
    !wantsAnonymous && !!options.fastToken && !!auth.authcid && sasl2Feature.inline.fastMechanisms.includes(options.fastToken.mechanism)

  let selectedMechanism: string | undefined
  let initialResponseB64: string | undefined
  let scramSession: Awaited<ReturnType<typeof createScramSession>> | undefined
  let usingFast: FastToken | undefined

  if (canUseFast && options.fastToken) {
    usingFast = options.fastToken
    selectedMechanism = options.fastToken.mechanism
    initialResponseB64 = await computeHtInitialResponse(options.fastToken.mechanism, auth.authcid ?? "", options.fastToken.token)
  } else if (wantsAnonymous) {
    if (!sasl2Feature.mechanisms.includes("ANONYMOUS")) {
      throw new SASLError("no-supported-mechanism")
    }
    selectedMechanism = "ANONYMOUS"
    initialResponseB64 = anonymousAuthChallenge(auth)
  } else {
    selectedMechanism = SASL2_MECHANISM_PREFERENCE.find((m) => sasl2Feature.mechanisms.includes(m))
    if (!selectedMechanism) {
      throw new SASLError("no-supported-mechanism")
    }

    if (selectedMechanism === "SCRAM-SHA-256" || selectedMechanism === "SCRAM-SHA-1") {
      scramSession = await createScramSession(selectedMechanism as ScramMechanism, auth, undefined, {
        mechanisms: sasl2Feature.mechanisms,
        channelBindings: options.channelBindings,
        requireDowngradeProtection: options.requireDowngradeProtection,
      })
      initialResponseB64 = utf8ToB64(scramSession.clientFirstMessage)
    } else if (selectedMechanism === "PLAIN") {
      initialResponseB64 = plainAuthChallenge(auth)
    } else if (selectedMechanism === "X-OAUTH2") {
      initialResponseB64 = xOauth2Challenge(auth)
    }
  }

  const children: XmlElement[] = []
  if (initialResponseB64 !== undefined) {
    children.push(h("initial-response", {}, initialResponseB64))
  }

  const shouldUseBind2 = options.bind2 !== false && sasl2Feature.inline.bind2 && !options.resumeSm
  const requestedFastMechanism =
    options.requestFastToken && !wantsAnonymous
      ? FAST_MECHANISM_PREFERENCE.find((m) => sasl2Feature.inline.fastMechanisms.includes(m))
      : undefined

  // User-Agent is required by Bind 2 and FAST token issuance; generate one if omitted
  const userAgent =
    options.userAgent ?? (shouldUseBind2 || requestedFastMechanism ? { id: crypto.randomUUID(), software: "ideal-fortnight" } : undefined)
  if (userAgent) {
    children.push(buildUserAgentElement(userAgent))
  }

  // Inline Stream Management resumption (mutually exclusive with Bind 2)
  if (options.resumeSm && sasl2Feature.inline.sm) {
    children.push(resumeStream(String(options.resumeSm.h), options.resumeSm.previd))
  }

  let requestedCarbons = false
  let requestedCsiInactive = false
  if (shouldUseBind2) {
    const bind2Opts: Bind2InlineOptions = typeof options.bind2 === "object" ? options.bind2 : { tag: auth.resource || undefined }
    const built = buildBind2Element(bind2Opts, sasl2Feature.inline.bind2Features)
    children.push(built.element)
    requestedCarbons = built.requestedCarbons
    requestedCsiInactive = built.requestedCsiInactive
  }

  if (usingFast) {
    const fastAttrs: Record<string, string | undefined> = {
      xmlns: Namespaces.FAST,
      count: usingFast.count !== undefined ? String(usingFast.count) : undefined,
      invalidate: options.invalidateFastToken ? "true" : undefined,
    }
    children.push(h("fast", fastAttrs))
  }

  if (requestedFastMechanism) {
    children.push(h("request-token", { xmlns: Namespaces.FAST, mechanism: requestedFastMechanism }))
  }

  const authenticateStanza = h("authenticate", { xmlns: Namespaces.SASL2, mechanism: selectedMechanism }, children)
  let reply = await xmpp.sendAsync(authenticateStanza, parseSasl2Reply)

  if (scramSession) {
    if (reply.type !== "challenge") {
      throw new SASLError("unexpected-sasl-response")
    }
    const clientFinal = await scramSession.processServerFirst(b64ToUtf8(reply.data))
    reply = await xmpp.sendAsync(sasl2ResponseStanza(utf8ToB64(clientFinal)), parseSasl2Reply)
  }

  if (reply.type !== "success") {
    throw new SASLError("unexpected-sasl-response")
  }

  const additionalDataEl = Array.from(reply.element.childNodes).find((n): n is Element => isElement(n) && n.tagName === "additional-data")
  const additionalDataB64 = additionalDataEl?.textContent?.trim()

  if (scramSession) {
    if (!additionalDataB64) {
      throw new SASLError("missing-server-signature")
    }
    scramSession.verifyServerFinal(b64ToUtf8(additionalDataB64))
  } else if (usingFast) {
    if (!additionalDataB64) {
      throw new SASLError("missing-responder-hmac")
    }
    await verifyHtResponderData(usingFast.mechanism, usingFast.token, additionalDataB64)
  }

  const result = parseSasl2Success(reply.element, {
    requestedCarbons,
    requestedCsiInactive,
    requestedFastMechanism,
  })

  if (result.fastToken) {
    options.onFastToken?.(result.fastToken)
  }

  return result
}
