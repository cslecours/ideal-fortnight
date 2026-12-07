import { createElement } from "../../xml/createElement.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { XMPPConnectionState } from "../XMPPConnection.js"
import { StanzaError } from "../xmpp.errors.js"

// XEP-0199: XMPP Ping — https://xmpp.org/extensions/xep-0199.html

export interface PingPluginOptions {
  /** Optional DiscoPlugin to advertise urn:xmpp:ping support. */
  disco?: DiscoPlugin
  /** Periodic keepalive interval in ms (disabled when omitted or <= 0). */
  intervalMs?: number
  /** Timeout per ping IQ in ms (default: 10_000). */
  timeoutMs?: number
  /** Consecutive missed/timed-out keepalive pings before aborting the connection (default: 2). */
  maxMissedPings?: number
  /** Automatically start keepalive on Connected and stop on Disconnected when intervalMs > 0 (default: true). */
  autoStart?: boolean
  /** Invoked whenever a keepalive ping succeeds with its round-trip time in ms. */
  onPing?: (rttMs: number) => void
  /** Invoked when a keepalive ping fails/times out. */
  onTimeout?: (missedCount: number, error: unknown) => void
  /** Optional clock source for deterministic testing (default: () => Date.now()). */
  now?: () => number
}

const DEFAULT_PING_TIMEOUT_MS = 10_000
const DEFAULT_MAX_MISSED_PINGS = 2

export function pingElement(): XmlElement {
  return createElement("ping", { xmlns: Namespaces.PING })
}

export class PingPlugin extends BaseXMPPPlugin {
  private timer?: ReturnType<typeof setInterval>
  private missedPings = 0
  private keepaliveInFlight = false
  private readonly intervalMs?: number
  private readonly timeoutMs: number
  private readonly maxMissedPings: number
  private readonly now: () => number
  private pingListeners = new ListenerSet<[rttMs: number]>()
  private timeoutListeners = new ListenerSet<[missedCount: number, error: unknown]>()

  constructor(
    private connection: XMPPPluginAPI,
    options: PingPluginOptions = {}
  ) {
    super()
    this.intervalMs = options.intervalMs
    this.timeoutMs = options.timeoutMs ?? DEFAULT_PING_TIMEOUT_MS
    this.maxMissedPings = Math.max(1, options.maxMissedPings ?? DEFAULT_MAX_MISSED_PINGS)
    this.now = options.now ?? (() => Date.now())
    if (options.onPing) this.pingListeners.add(options.onPing)
    if (options.onTimeout) this.timeoutListeners.add(options.onTimeout)

    this.registerDiscoFeature(options.disco, Namespaces.PING)

    // XEP-0199 §4.1: respond to incoming <ping xmlns="urn:xmpp:ping"/> IQ get with empty <iq type="result"/>
    this.addCleanup(this.connection.registerIqHandler({ type: "get", childTagName: "ping", xmlns: Namespaces.PING }, () => undefined))

    if (this.intervalMs && this.intervalMs > 0 && options.autoStart !== false) {
      this.addCleanup(
        this.connection.onConnectionStatusChange((status) => {
          if (status === XMPPConnectionState.Connected) {
            this.startKeepalive()
          } else if (
            status === XMPPConnectionState.Disconnected ||
            status === XMPPConnectionState.Disconnecting ||
            status === XMPPConnectionState.ConnectionFailed
          ) {
            this.stopKeepalive()
          }
        })
      )
    }
  }

  /**
   * Send a XEP-0199 ping IQ to `to` (or to the user's own server when omitted) and resolve with the RTT in ms.
   */
  async ping(to?: string, timeoutMs = this.timeoutMs): Promise<number> {
    const startedAt = this.now()
    const attrs = to ? { to } : {}
    await this.connection.sendIq("get", attrs, pingElement(), timeoutMs)
    return Math.max(0, this.now() - startedAt)
  }

  /**
   * Start periodic keepalive pings to the server.
   */
  startKeepalive(intervalMs = this.intervalMs): void {
    if (!intervalMs || intervalMs <= 0) {
      return
    }
    this.stopKeepalive()
    this.missedPings = 0
    this.timer = setInterval(() => {
      void this.runKeepaliveTick()
    }, intervalMs)
  }

  /**
   * Stop periodic keepalive pings.
   */
  stopKeepalive(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer)
      this.timer = undefined
    }
    this.missedPings = 0
    this.keepaliveInFlight = false
  }

  get isKeepaliveRunning(): boolean {
    return this.timer !== undefined
  }

  onPing(callback: (rttMs: number) => void): () => void {
    return this.pingListeners.add(callback)
  }

  onTimeout(callback: (missedCount: number, error: unknown) => void): () => void {
    return this.timeoutListeners.add(callback)
  }

  private async runKeepaliveTick(): Promise<void> {
    if (this.keepaliveInFlight) {
      return
    }
    this.keepaliveInFlight = true
    try {
      const target = this.connection.context.domain
      const rtt = await this.ping(target, this.timeoutMs)
      this.missedPings = 0
      this.pingListeners.emit(rtt)
    } catch (error) {
      // XEP-0199 §4.3.1: receiving service-unavailable or feature-not-implemented still proves the server is reachable
      if (
        error instanceof StanzaError &&
        (error.definedCondition === "service-unavailable" || error.definedCondition === "feature-not-implemented")
      ) {
        this.missedPings = 0
        return
      }
      this.missedPings++
      this.timeoutListeners.emit(this.missedPings, error)
      if (this.missedPings >= this.maxMissedPings) {
        this.stopKeepalive()
        this.connection.abort()
      }
    } finally {
      this.keepaliveInFlight = false
    }
  }

  protected override onDispose(): void {
    this.stopKeepalive()
    this.pingListeners.clear()
    this.timeoutListeners.clear()
  }
}
