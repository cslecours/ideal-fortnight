import { isElement, parseXml } from "../../xml/parseXml.js"
import { getDomain } from "../jid.js"

// XEP-0156: Discovering Alternative XMPP Connection Methods — https://xmpp.org/extensions/xep-0156.html

export const ALT_CONNECTION_REL = {
  WEBSOCKET: "urn:xmpp:alt-connections:websocket",
  BOSH: "urn:xmpp:alt-connections:xbosh",
  HTTP_POLL: "urn:xmpp:alt-connections:httppoll",
} as const

export interface AltConnectionEndpoint {
  rel: string
  href: string
}

export interface AltConnectionDiscoveryResult {
  domain: string
  websocket: string[]
  bosh: string[]
  endpoints: AltConnectionEndpoint[]
}

export interface DiscoverAltConnectionsOptions {
  /** Custom fetch implementation (defaults to `globalThis.fetch`). */
  fetch?: typeof globalThis.fetch
  /** Prefer `.well-known/host-meta.json` before `.well-known/host-meta` (default: false). */
  preferJson?: boolean
  /** Request timeout in milliseconds (default: 10000). */
  timeoutMs?: number
  /** HTTP scheme to use for `.well-known` lookup (default: "https"). */
  scheme?: "https" | "http"
}

const DEFAULT_DISCOVERY_TIMEOUT_MS = 10_000

/**
 * Parse XEP-0156 `<Link rel="..." href="..."/>` entries from an XRD XML document (`/.well-known/host-meta`).
 */
export function parseHostMetaXml(xml: string): AltConnectionEndpoint[] {
  const root = parseXml(xml)
  const endpoints: AltConnectionEndpoint[] = []

  for (const child of Array.from(root.childNodes)) {
    if (!isElement(child) || child.tagName.toLowerCase() !== "link") {
      continue
    }
    const rel = child.getAttribute("rel")
    const href = child.getAttribute("href")
    if (rel && href) {
      endpoints.push({ rel, href })
    }
  }

  return endpoints
}

/**
 * Parse XEP-0156 `{ links: [{ rel, href }] }` entries from a JRD JSON document (`/.well-known/host-meta.json`).
 */
export function parseHostMetaJson(input: string | Record<string, unknown>): AltConnectionEndpoint[] {
  const parsed = typeof input === "string" ? (JSON.parse(input) as unknown) : input
  if (!parsed || typeof parsed !== "object") {
    return []
  }
  const links = (parsed as { links?: unknown }).links
  if (!Array.isArray(links)) {
    return []
  }

  const endpoints: AltConnectionEndpoint[] = []
  for (const item of links) {
    if (!item || typeof item !== "object") {
      continue
    }
    const rel = (item as { rel?: unknown }).rel
    const href = (item as { href?: unknown }).href
    if (typeof rel === "string" && rel.length > 0 && typeof href === "string" && href.length > 0) {
      endpoints.push({ rel, href })
    }
  }
  return endpoints
}

function parseHostMetaBody(body: string, contentType: string | null): AltConnectionEndpoint[] {
  const trimmed = body.trim()
  if (!trimmed) {
    return []
  }
  const isJson = contentType?.includes("json") || trimmed.startsWith("{")
  if (isJson) {
    return parseHostMetaJson(trimmed)
  }
  return parseHostMetaXml(trimmed)
}

function isValidWebSocketUrl(href: string): boolean {
  try {
    const parsed = new URL(href)
    return parsed.protocol === "wss:" || parsed.protocol === "ws:"
  } catch {
    return false
  }
}

function isValidHttpUrl(href: string): boolean {
  try {
    const parsed = new URL(href)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

async function fetchWithTimeout(fetchImpl: typeof globalThis.fetch, url: string, accept: string, timeoutMs: number): Promise<Response> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined
  const timer = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined
  try {
    return await fetchImpl(url, {
      method: "GET",
      headers: { Accept: accept },
      signal: controller?.signal,
    })
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

/**
 * Discover XMPP alternative connection endpoints (WebSocket / BOSH) for a JID or domain
 * via XEP-0156 (`/.well-known/host-meta` and `/.well-known/host-meta.json`).
 */
export async function discoverAltConnections(
  jidOrDomain: string,
  options: DiscoverAltConnectionsOptions = {}
): Promise<AltConnectionDiscoveryResult> {
  const domain = getDomain(jidOrDomain.trim())
  if (!domain) {
    throw new Error(`Invalid JID or domain for XEP-0156 discovery: "${jidOrDomain}"`)
  }

  const fetchImpl = options.fetch ?? globalThis.fetch
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is not available for XEP-0156 discovery")
  }

  const scheme = options.scheme ?? "https"
  const timeoutMs = options.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS
  const candidates = options.preferJson
    ? [
        {
          url: `${scheme}://${domain}/.well-known/host-meta.json`,
          accept: "application/jrd+json, application/json",
        },
        {
          url: `${scheme}://${domain}/.well-known/host-meta`,
          accept: "application/xrd+xml, application/xml, text/xml, application/jrd+json, application/json",
        },
      ]
    : [
        {
          url: `${scheme}://${domain}/.well-known/host-meta`,
          accept: "application/xrd+xml, application/xml, text/xml, application/jrd+json, application/json",
        },
        {
          url: `${scheme}://${domain}/.well-known/host-meta.json`,
          accept: "application/jrd+json, application/json",
        },
      ]

  let endpoints: AltConnectionEndpoint[] = []
  let lastError: unknown

  for (const candidate of candidates) {
    try {
      const response = await fetchWithTimeout(fetchImpl, candidate.url, candidate.accept, timeoutMs)
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status} fetching ${candidate.url}`)
        continue
      }
      const body = await response.text()
      const parsed = parseHostMetaBody(body, response.headers.get("content-type"))
      if (parsed.length > 0) {
        endpoints = parsed
        break
      }
    } catch (error) {
      lastError = error
    }
  }

  const websocket = endpoints.filter((e) => e.rel === ALT_CONNECTION_REL.WEBSOCKET && isValidWebSocketUrl(e.href)).map((e) => e.href)
  const bosh = endpoints.filter((e) => e.rel === ALT_CONNECTION_REL.BOSH && isValidHttpUrl(e.href)).map((e) => e.href)

  if (endpoints.length === 0 && lastError instanceof Error) {
    throw lastError
  }

  return { domain, websocket, bosh, endpoints }
}

/**
 * Convenience helper to resolve the primary XMPP WebSocket URL (`urn:xmpp:alt-connections:websocket`)
 * for a JID or domain via XEP-0156.
 */
export async function discoverWebSocketUrl(jidOrDomain: string, options: DiscoverAltConnectionsOptions = {}): Promise<string> {
  const result = await discoverAltConnections(jidOrDomain, options)
  const wsUrl = result.websocket[0]
  if (!wsUrl) {
    throw new Error(`No XEP-0156 WebSocket endpoint found for domain "${result.domain}"`)
  }
  return wsUrl
}
