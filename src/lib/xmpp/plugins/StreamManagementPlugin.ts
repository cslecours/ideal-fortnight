import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { BaseXMPPPlugin } from "../BasePlugin"
import { Namespaces } from "../namespaces"
import type { XMPPPluginAPI } from "../XMPP.api"
import { XMPPConnectionState } from "../XMPPConnection"
import { type DefinedConditions, StanzaError } from "../xmpp.errors"

/** @deprecated Use `Namespaces.SM` directly. */
export const SM_NAMESPACE = Namespaces.SM

const STANZA_FILTERS = [{ tagName: "iq" }, { tagName: "presence" }, { tagName: "message" }]

export interface StreamManagementContext {
  enabled: boolean
  resume: boolean
  max: number | undefined
  id: string | undefined
}

export interface StreamManagementPluginOptions {
  /** Request stream resumption support when enabling SM (default: true). */
  resume?: boolean
  /** Send an automatic <r/> ack request every N unacked outgoing stanzas (default: 5; set 0 to disable). */
  requestAckThreshold?: number
  /** Invoked when Stream Management is enabled via <enabled/>. */
  onEnabled?: (context: StreamManagementContext) => void
  /** Invoked whenever outgoing stanzas are acknowledged by the server via <a/> or <resumed/>. */
  onAck?: (ackedStanzas: XmlElement[], h: number) => void
  /** Invoked when a stream is successfully resumed via <resumed/>. */
  onResumed?: (info: { previd: string; h: number; replayedCount: number }) => void
  /** Invoked whenever SM state or counters change (useful for reactive UIs). */
  onStateChange?: () => void
}

/** @deprecated Use `StreamManagementPluginOptions`. */
export type StreamManagementOptions = StreamManagementPluginOptions

interface QueuedStanza {
  h: number
  stanza: XmlElement
}

export function incrementHandledCount(count: number): number {
  return (count + 1) >>> 0
}

export function parseSmEnabled(element: Element): StreamManagementContext {
  const maxAttr = element.getAttribute("max")
  const parsedMax = maxAttr !== null ? Number.parseInt(maxAttr, 10) : Number.NaN
  const resumeAttr = element.getAttribute("resume")
  return {
    enabled: true,
    resume: resumeAttr === "true" || resumeAttr === "1",
    id: element.getAttribute("id") ?? undefined,
    max: Number.isNaN(parsedMax) ? undefined : parsedMax,
  }
}

export function parseSmFailed(element: Element): StanzaError {
  const condition = Array.from(element.childNodes).find(
    (node): node is Element => isElement(node) && node.getAttribute("xmlns") === Namespaces.STANZAS && node.tagName !== "text"
  )?.tagName as DefinedConditions | undefined

  return new StanzaError("cancel", condition ?? "undefined-condition")
}

export class StreamManagementPlugin extends BaseXMPPPlugin {
  private smContext: StreamManagementContext = { enabled: false, resume: false, max: undefined, id: undefined }
  private counts = { incoming: 0, outgoing: 0 }
  private lastAckedOutgoing = 0
  private unackedQueue: QueuedStanza[] = []
  private stanzasSinceLastRequest = 0
  private justResumed = false

  private readonly wantResume: boolean
  private readonly requestAckThreshold: number
  private readonly onEnabled?: (context: StreamManagementContext) => void
  private readonly onAck?: (ackedStanzas: XmlElement[], h: number) => void
  private readonly onResumed?: (info: { previd: string; h: number; replayedCount: number }) => void
  private readonly onStateChange?: () => void

  constructor(
    private connection: XMPPPluginAPI,
    options: StreamManagementPluginOptions = {}
  ) {
    super()
    this.wantResume = options.resume ?? true
    this.requestAckThreshold = options.requestAckThreshold ?? 5
    this.onEnabled = options.onEnabled
    this.onAck = options.onAck
    this.onResumed = options.onResumed
    this.onStateChange = options.onStateChange

    this.addCleanup(
      this.connection.onOutgoingMessage(STANZA_FILTERS, (stanza) => {
        if (!this.smContext.enabled) {
          return
        }
        this.counts.outgoing = incrementHandledCount(this.counts.outgoing)
        this.unackedQueue.push({ h: this.counts.outgoing, stanza })
        this.stanzasSinceLastRequest++
        this.onStateChange?.()

        if (this.requestAckThreshold > 0 && this.stanzasSinceLastRequest >= this.requestAckThreshold) {
          this.requestAck()
        }
      })
    )

    this.addCleanup(
      this.connection.on(STANZA_FILTERS, () => {
        if (this.smContext.enabled) {
          this.counts.incoming = incrementHandledCount(this.counts.incoming)
          this.onStateChange?.()
        }
      })
    )

    // Respond to server <r/> with <a h="incoming"/>
    this.addCleanup(
      this.connection.on({ tagName: "r", xmlns: SM_NAMESPACE }, () => {
        if (!this.smContext.enabled) {
          return
        }
        return createElement("a", { xmlns: SM_NAMESPACE, h: this.counts.incoming.toString() })
      })
    )

    // Process server <a h="..."/> to prune acknowledged outbound stanzas
    this.addCleanup(
      this.connection.on({ tagName: "a", xmlns: SM_NAMESPACE }, (el) => {
        if (!this.smContext.enabled) {
          return
        }
        const hAttr = el.getAttribute("h")
        if (hAttr === null) return
        const serverH = Number.parseInt(hAttr, 10)
        if (!Number.isNaN(serverH)) {
          this.acknowledgeUpTo(serverH)
        }
      })
    )

    // Register stream resumption hook before resource bind
    if (typeof this.connection.registerStreamResumeHook === "function") {
      this.addCleanup(this.connection.registerStreamResumeHook(() => this.tryResume()))
    }

    this.addCleanup(
      this.connection.onConnectionStatusChange(async (status) => {
        if (status === XMPPConnectionState.Disconnecting) {
          // Explicit disconnect invalidates any resumable SM session
          this.reset()
          return
        }

        if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
          // Unexpected drop: stop counting until re-enabled or resumed, but keep id/counts/queue for resumption
          this.smContext = { ...this.smContext, enabled: false }
          this.onStateChange?.()
          return
        }

        if (status === XMPPConnectionState.Connected) {
          if (this.justResumed) {
            this.justResumed = false
            return
          }

          const inlineSm = this.connection.context.sasl2Result?.smEnabled
          if (inlineSm) {
            this.counts.incoming = 0
            this.counts.outgoing = 0
            this.lastAckedOutgoing = 0
            this.unackedQueue = []
            this.stanzasSinceLastRequest = 0
            this.smContext = inlineSm
            this.onEnabled?.(this.smContext)
            this.onStateChange?.()
            return
          }

          const canEnable = this.connection.context.features?.some((x) => x.xmlns === SM_NAMESPACE && x.name === "sm")
          if (!canEnable) return

          try {
            this.smContext = await this.connection.sendAsync(enableStreamManagement(this.wantResume ? "true" : undefined), (e) => {
              if (e.getAttribute("xmlns") !== SM_NAMESPACE) {
                return null
              }
              if (e.tagName === "enabled") {
                this.counts.incoming = 0
                this.counts.outgoing = 0
                this.lastAckedOutgoing = 0
                this.unackedQueue = []
                this.stanzasSinceLastRequest = 0
                return parseSmEnabled(e)
              }
              if (e.tagName === "failed") {
                throw parseSmFailed(e)
              }
              return null
            })
            this.onEnabled?.(this.smContext)
            this.onStateChange?.()
          } catch (error) {
            this.reset()
            console.error("Failed to enable Stream Management:", error)
          }
        }
      })
    )
  }

  get context(): Readonly<StreamManagementContext> {
    return this.smContext
  }

  get incomingCount(): number {
    return this.counts.incoming
  }

  get outgoingCount(): number {
    return this.counts.outgoing
  }

  get unackedStanzas(): readonly XmlElement[] {
    return this.unackedQueue.map((item) => item.stanza)
  }

  requestAck(): void {
    if (!this.smContext.enabled) {
      return
    }
    this.stanzasSinceLastRequest = 0
    this.connection.sendRaw(createElement("r", { xmlns: SM_NAMESPACE }))
  }

  reset(): void {
    this.smContext = { enabled: false, resume: false, max: undefined, id: undefined }
    this.counts = { incoming: 0, outgoing: 0 }
    this.lastAckedOutgoing = 0
    this.unackedQueue = []
    this.stanzasSinceLastRequest = 0
    this.justResumed = false
    this.onStateChange?.()
  }

  protected override onDispose(): void {
    this.reset()
  }

  private acknowledgeUpTo(serverH: number): XmlElement[] {
    const normalizedH = serverH >>> 0
    const ackedCount = (normalizedH - this.lastAckedOutgoing) >>> 0
    if (ackedCount === 0 || ackedCount > this.unackedQueue.length) {
      return []
    }
    const acked = this.unackedQueue.splice(0, ackedCount).map((item) => item.stanza)
    this.lastAckedOutgoing = normalizedH
    if (acked.length > 0) {
      this.onAck?.(acked, normalizedH)
      this.onStateChange?.()
    }
    return acked
  }

  private async tryResume(): Promise<boolean> {
    if (!this.smContext.resume || !this.smContext.id) {
      return false
    }
    const serverSupportsSm = this.connection.context.features?.some((x) => x.xmlns === SM_NAMESPACE && x.name === "sm")
    if (!serverSupportsSm) {
      this.reset()
      return false
    }

    const previd = this.smContext.id
    try {
      const result = await this.connection.sendAsync(resumeStream(this.counts.incoming.toString(), previd), (e) => {
        if (e.getAttribute("xmlns") !== SM_NAMESPACE) {
          return null
        }
        if (e.tagName === "resumed") {
          const hAttr = e.getAttribute("h")
          const parsedH = hAttr !== null ? Number.parseInt(hAttr, 10) : Number.NaN
          return {
            resumed: true as const,
            h: Number.isNaN(parsedH) ? this.lastAckedOutgoing : parsedH >>> 0,
            previd: e.getAttribute("previd") ?? previd,
          }
        }
        if (e.tagName === "failed") {
          const hAttr = e.getAttribute("h")
          const parsedH = hAttr !== null ? Number.parseInt(hAttr, 10) : Number.NaN
          return {
            resumed: false as const,
            h: Number.isNaN(parsedH) ? undefined : parsedH >>> 0,
          }
        }
        return null
      })

      if (!result.resumed) {
        if (result.h !== undefined) {
          this.acknowledgeUpTo(result.h)
        }
        this.reset()
        return false
      }

      this.smContext = { ...this.smContext, enabled: true, id: result.previd }
      this.justResumed = true
      this.acknowledgeUpTo(result.h)

      // Replay unacknowledged stanzas without re-triggering outgoing stanza counting
      const toReplay = [...this.unackedQueue]
      for (const item of toReplay) {
        this.connection.sendRaw(item.stanza)
      }

      this.onResumed?.({ previd: result.previd, h: result.h, replayedCount: toReplay.length })
      this.onStateChange?.()
      return true
    } catch {
      this.reset()
      return false
    }
  }
}

/** @deprecated Instantiate `new StreamManagementPlugin(connection, options)` or use `client.register(...)` so you can call `dispose()`. */
export const withStreamManagement = <T extends XMPPPluginAPI>(connection: T, options?: StreamManagementPluginOptions): T => {
  new StreamManagementPlugin(connection, options)
  return connection
}

function enableStreamManagement(resume: "true" | undefined): XmlElement {
  return createElement("enable", { xmlns: SM_NAMESPACE, resume })
}

export function resumeStream(h: string, previd: string): XmlElement {
  return createElement("resume", { xmlns: SM_NAMESPACE, h, previd })
}
