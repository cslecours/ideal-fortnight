import { ListenerSet, type Unsubscribe } from "../events/ListenerSet.js"
import { Websocket } from "../websocket/websocket.js"
import { ConnectionStatus } from "../websocket/websocket.models.js"
import { createElement } from "../xml/createElement.js"
import { findChildElement, getChildText, isElement, parseXml } from "../xml/parseXml.js"
import { render } from "../xml/render.js"
import type { XmlAttributes, XmlElement, XmlNode } from "../xml/xmlElement.js"
import { doAuth } from "./auth/auth.js"
import type { AuthData } from "./auth/auth.models.js"
import { doSasl2Auth, parseSasl2Feature, type Sasl2Options, type Sasl2Result } from "./auth/sasl2.js"
import { bindStanza, closeStanza, openStanza } from "./auth/xmlAuthMessages.js"
import { Namespaces } from "./namespaces.js"
import { type IqStanzaAttrs, iqErrorStanza, iqResultStanza, iqStanza, presenceStanza } from "./stanza.js"
import { type DiscoverAltConnectionsOptions, discoverWebSocketUrl } from "./stream/altConnections.js"
import { extractChannelBindingTypes, featureDetection, hasFeature, isStreamFeatures } from "./stream/featureDetection.js"
import type { IqHandler, IqHandlerCriteria, StanzaFilter, XMPPPluginAPI } from "./XMPP.api.js"
import { BindError, detectErrors, parseStreamError, StanzaError, type StreamError } from "./xmpp.errors.js"

export enum XMPPConnectionState {
  None = "none",
  Connecting = "connecting",
  ConnectionFailed = "failed",
  Authenticating = "authenticating",
  Connected = "connected",
  Disconnecting = "disconnecting",
  Disconnected = "disconnected",
}

export interface ReconnectOptions {
  initialDelayMs?: number
  maxDelayMs?: number
  maxAttempts?: number
}

export interface ConnectOptions {
  /** WebSocket endpoint URL. When omitted, auto-discovered from `auth.domain` via XEP-0156. */
  url?: string | URL
  auth: AuthData
  reconnect?: boolean | ReconnectOptions
  /** Optional XEP-0156 host-meta discovery options used when `url` is omitted. */
  discovery?: DiscoverAltConnectionsOptions
  /**
   * Configure XEP-0388 (SASL 2) + XEP-0386 (Bind 2) + XEP-0484 (FAST).
   * Enabled automatically when advertised by the server; pass `false` to force legacy SASL 1.
   */
  sasl2?: boolean | Sasl2Options
}

const DEFAULT_IQ_TIMEOUT_MS = 30_000

/**
 * RFC 6120 §3.3 randomized truncated binary exponential backoff.
 */
export function computeBackoffDelay(attempt: number, initialDelayMs = 1_000, maxDelayMs = 60_000, rng: () => number = Math.random): number {
  const cap = Math.min(maxDelayMs, initialDelayMs * 2 ** Math.max(0, attempt))
  return Math.floor(rng() * cap)
}

export class XMPPConnection implements XMPPPluginAPI {
  private websocket: Websocket

  public jid?: string

  public context: { domain?: string; features?: ReturnType<typeof featureDetection>; sasl2Result?: Sasl2Result } = {}

  private _status: XMPPConnectionState = XMPPConnectionState.None
  private statusListeners = new ListenerSet<[XMPPConnectionState]>()
  private elementListeners = new ListenerSet<[Element]>()
  private outgoingMessageListeners = new ListenerSet<[XmlElement]>()
  private streamErrorListeners = new ListenerSet<[StreamError]>()
  private cleanups = new Set<Unsubscribe>()
  private iqHandlers: Array<{ criteria: IqHandlerCriteria; handler: IqHandler }> = []
  private presenceExtensions: Array<() => XmlElement | undefined> = []
  private streamResumeHook?: () => Promise<boolean>

  private manualDisconnect = false
  private lastConnectOptions?: ConnectOptions
  private reconnectAttempt = 0
  private reconnectTimer?: ReturnType<typeof setTimeout>

  constructor(websocket: Websocket = new Websocket()) {
    this.websocket = websocket

    this.trackCleanup(
      this.websocket.onMessage((raw) => {
        this.elementListeners.emit(parseXml(raw))
      })
    )

    this.trackCleanup(
      this.websocket.onConnectionStatusChange((s) => {
        if (s === ConnectionStatus.Failed) {
          this.setStatus(XMPPConnectionState.ConnectionFailed)
          this.scheduleReconnectIfEnabled()
        } else if (s === ConnectionStatus.Closed) {
          if (this._status !== XMPPConnectionState.None && this._status !== XMPPConnectionState.ConnectionFailed) {
            this.setStatus(XMPPConnectionState.Disconnected)
            this.scheduleReconnectIfEnabled()
          }
        }
      })
    )

    // RFC 6120 §4.9: handle <stream:error>
    this.trackCleanup(
      this.elementListeners.add((el) => {
        if (el.tagName === "stream:error" || (el.tagName === "error" && el.getAttribute("xmlns") === Namespaces.STREAM)) {
          const streamError = parseStreamError(el)
          this.streamErrorListeners.emit(streamError)
          this.websocket.close()
        }
      })
    )

    // RFC 7395 §3.6: handle inbound <close xmlns="urn:ietf:params:xml:ns:xmpp-framing"/>
    this.on({ tagName: "close", xmlns: Namespaces.FRAMING }, () => {
      if (this._status !== XMPPConnectionState.Disconnecting && this._status !== XMPPConnectionState.Disconnected) {
        this.setStatus(XMPPConnectionState.Disconnecting)
      }
      this.websocket.close()
    })

    // RFC 6120 §8.2.3: route inbound IQ get/set stanzas and send a mandatory result or error reply
    this.trackCleanup(
      this.elementListeners.add((el) => {
        if (el.tagName !== "iq") return
        const type = el.getAttribute("type")
        if (type === "get" || type === "set") {
          void this.handleInboundIq(el)
        }
      })
    )
  }

  private setStatus(status: XMPPConnectionState) {
    this._status = status
    this.statusListeners.emit(status)
  }

  private trackCleanup(cleanup: Unsubscribe): Unsubscribe {
    const wrapped = () => {
      this.cleanups.delete(wrapped)
      cleanup()
    }
    this.cleanups.add(wrapped)
    return wrapped
  }

  private async handleInboundIq(iq: Element) {
    const id = iq.getAttribute("id") ?? undefined
    const to = iq.getAttribute("from") ?? undefined
    const iqType = iq.getAttribute("type") as "get" | "set"
    const child = Array.from(iq.childNodes).find(isElement)

    if (!child) {
      this.safeSend(iqErrorStanza({ id, to, from: this.jid }, "modify", "bad-request"))
      return
    }

    const childXmlns = child.getAttribute("xmlns")
    const entry = this.iqHandlers.find(({ criteria }) => {
      const typeMatch = !criteria.type || criteria.type === iqType
      const tagMatch = !criteria.childTagName || criteria.childTagName === child.tagName
      const xmlnsMatch = criteria.xmlns === childXmlns
      return typeMatch && tagMatch && xmlnsMatch
    })

    if (!entry) {
      this.safeSend(iqErrorStanza({ id, to, from: this.jid }, "cancel", "service-unavailable"))
      return
    }

    try {
      const replyChild = await entry.handler(iq, child)
      this.safeSend(iqResultStanza({ id, to, from: this.jid }, replyChild ?? undefined))
    } catch (error) {
      if (error instanceof StanzaError) {
        this.safeSend(iqErrorStanza({ id, to, from: this.jid }, error.errorType, error.definedCondition))
      } else {
        this.safeSend(iqErrorStanza({ id, to, from: this.jid }, "wait", "internal-server-error"))
      }
    }
  }

  private safeSend(element: XmlElement) {
    if (this.websocket.isOpen) {
      this.internalSend(element)
    }
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
  }

  private scheduleReconnectIfEnabled() {
    if (this.manualDisconnect || !this.lastConnectOptions?.reconnect || this.reconnectTimer !== undefined) {
      return
    }
    const opts = this.lastConnectOptions.reconnect === true ? {} : this.lastConnectOptions.reconnect
    const maxAttempts = opts.maxAttempts ?? Number.POSITIVE_INFINITY
    if (this.reconnectAttempt >= maxAttempts) {
      return
    }

    const delay = computeBackoffDelay(this.reconnectAttempt, opts.initialDelayMs, opts.maxDelayMs)
    this.reconnectAttempt++
    const connectOpts = this.lastConnectOptions
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      if (!this.manualDisconnect) {
        this.connect(connectOpts).catch(() => {
          this.scheduleReconnectIfEnabled()
        })
      }
    }, delay)
  }

  public registerIqHandler(criteria: IqHandlerCriteria, handler: IqHandler): () => void {
    const entry = { criteria, handler }
    this.iqHandlers.push(entry)
    return () => {
      const idx = this.iqHandlers.indexOf(entry)
      if (idx !== -1) {
        this.iqHandlers.splice(idx, 1)
      }
    }
  }

  public registerPresenceExtension(provider: () => XmlElement | undefined): () => void {
    this.presenceExtensions.push(provider)
    return () => {
      const idx = this.presenceExtensions.indexOf(provider)
      if (idx !== -1) {
        this.presenceExtensions.splice(idx, 1)
      }
    }
  }

  public registerStreamResumeHook(hook: () => Promise<boolean>): () => void {
    this.streamResumeHook = hook
    return () => {
      if (this.streamResumeHook === hook) {
        this.streamResumeHook = undefined
      }
    }
  }

  public onStreamError(callback: (error: StreamError) => void): () => void {
    return this.trackCleanup(this.streamErrorListeners.add(callback))
  }

  public sendAsync<T>(stanza: XmlElement, mapper: (str: Element) => T | null, msTimeout?: number | undefined): Promise<NonNullable<T>> {
    return new Promise<NonNullable<T>>((resolve, reject) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let unsubElement: Unsubscribe | undefined
      let unsubError: Unsubscribe | undefined
      let unsubStatus: Unsubscribe | undefined

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
        unsubElement?.()
        unsubError?.()
        unsubStatus?.()
      }

      const settle = (fn: () => void) => {
        if (settled) return
        settled = true
        cleanup()
        fn()
      }

      unsubElement = this.elementListeners.add((el) => {
        try {
          const mapped = mapper(el)
          if (mapped != null) {
            settle(() => resolve(mapped))
          }
        } catch (err) {
          settle(() => reject(err))
        }
      })

      unsubError = this.streamErrorListeners.add((err) => {
        settle(() => reject(err))
      })

      let isInitialStatus = true
      unsubStatus = this.websocket.onConnectionStatusChange((status) => {
        if (isInitialStatus) {
          return
        }
        if (status === ConnectionStatus.Closed || status === ConnectionStatus.Failed) {
          settle(() => reject(new Error(`XMPP transport ${status} while awaiting response`)))
        }
      })
      isInitialStatus = false

      if (msTimeout) {
        timer = setTimeout(() => {
          settle(() => reject(new Error(`XMPP request timed out after ${msTimeout}ms`)))
        }, msTimeout)
      }

      try {
        this.internalSend(stanza)
      } catch (err) {
        settle(() => reject(err))
      }
    })
  }

  public on(criteria: StanzaFilter | StanzaFilter[], callback: (e: Element) => void | XmlElement): () => void {
    const criteriaArray = Array.isArray(criteria) ? criteria : [criteria]

    return this.trackCleanup(
      this.elementListeners.add((el) => {
        const matches = criteriaArray.some(({ tagName, xmlns }) => {
          const tagMatch = !tagName || el.tagName === tagName
          const xmlnsMatch = !xmlns || el.getAttribute("xmlns") === xmlns
          return tagMatch && xmlnsMatch
        })
        if (matches) {
          const result = callback(el)
          if (result) {
            this.internalSend(result)
          }
        }
      })
    )
  }

  public onSelfPresence(callback: (e: Element) => void): () => void {
    return this.on({ tagName: "presence", xmlns: Namespaces.CLIENT }, (e) => {
      const from = e.getAttribute("from")
      if (from === this.jid) {
        callback(e)
      }
    })
  }

  public onOutgoingMessage(criteria: StanzaFilter | StanzaFilter[], callback: (e: XmlElement) => void): () => void {
    const criteriaArray = Array.isArray(criteria) ? criteria : [criteria]

    return this.trackCleanup(
      this.outgoingMessageListeners.add((el) => {
        const matches = criteriaArray.some(({ tagName, xmlns }) => {
          const tagMatch = !tagName || el.tagName === tagName
          const xmlnsMatch = !xmlns || el.attrs?.xmlns === xmlns
          return tagMatch && xmlnsMatch
        })
        if (matches) {
          try {
            callback(el)
          } catch (e) {
            console.error(e)
          }
        }
      })
    )
  }

  public onConnectionStatusChange(callback: (s: XMPPConnectionState) => void): () => void {
    const unsub = this.trackCleanup(this.statusListeners.add(callback))
    callback(this._status)
    return unsub
  }

  public async sendIq(
    type: "set" | "get",
    attrs: Omit<IqStanzaAttrs, "id"> & XmlAttributes,
    stanza: XmlElement,
    msTimeout = DEFAULT_IQ_TIMEOUT_MS
  ) {
    const uniqueId = `${stanza.tagName}_${crypto.randomUUID()}`
    const response = await this.sendAsync(
      iqStanza(type, { from: this.jid, ...attrs, id: uniqueId }, stanza),
      (result) => {
        if (result.tagName !== "iq" || result.getAttribute("id") !== uniqueId) {
          return null
        }
        const iqType = result.getAttribute("type")
        return iqType === "result" || iqType === "error" ? result : null
      },
      msTimeout
    )
    detectErrors(response)
    return response
  }

  private async doBind(auth: AuthData) {
    if (!hasFeature(this.context.features ?? [], "bind", Namespaces.BIND)) {
      throw new Error("BIND EXPECTED")
    }

    let element: Element
    try {
      element = await this.sendIq("set", {}, bindStanza(auth.resource))
    } catch (error) {
      if (error instanceof StanzaError && error.definedCondition === "conflict") {
        throw new BindError("conflict")
      }
      throw error
    }

    const bindEl = findChildElement(element, "bind", Namespaces.BIND)
    const jid = bindEl ? getChildText(bindEl, "jid") : undefined

    return jid
  }

  private async requestFeatures(auth: AuthData) {
    this.context.features = await this.sendAsync(openStanza(auth.domain), (el) => (isStreamFeatures(el) ? featureDetection(el) : null))
  }

  private waitForSocketReady(): Promise<ConnectionStatus> {
    return new Promise<ConnectionStatus>((resolve) => {
      let settled = false
      let unsubscribe: Unsubscribe | undefined
      unsubscribe = this.websocket.onConnectionStatusChange((status) => {
        if (settled || status === ConnectionStatus.Connecting) {
          return
        }
        settled = true
        unsubscribe?.()
        resolve(status)
      })
      if (settled) {
        unsubscribe()
      }
    })
  }

  async connect(options: ConnectOptions): Promise<void> {
    const { auth } = options
    this.clearReconnectTimer()
    this.manualDisconnect = false
    this.lastConnectOptions = options
    this.setStatus(XMPPConnectionState.Connecting)

    this.context = { domain: auth.domain }
    try {
      const resolvedUrl = options.url ?? (await discoverWebSocketUrl(auth.domain, options.discovery))
      this.websocket.connect(resolvedUrl, ["xmpp"])
      const socketStatus = await this.waitForSocketReady()
      if (socketStatus !== ConnectionStatus.Open) {
        throw new Error(`WebSocket connection failed with status: ${socketStatus}`)
      }

      this.setStatus(XMPPConnectionState.Authenticating)

      await this.requestFeatures(auth)
      const channelBindings = extractChannelBindingTypes(this.context.features)
      const sasl2Feature = options.sasl2 !== false ? parseSasl2Feature(this.context.features) : undefined

      if (sasl2Feature) {
        const sasl2Opts: Sasl2Options = typeof options.sasl2 === "object" ? options.sasl2 : {}
        const sasl2Result = await doSasl2Auth(this, sasl2Feature, auth, {
          ...sasl2Opts,
          channelBindings: sasl2Opts.channelBindings ?? channelBindings,
        })
        this.context.sasl2Result = sasl2Result
        if (sasl2Result.jid) {
          this.jid = sasl2Result.jid
        }

        // XEP-0388 §3.4: SASL 2 does not restart the stream; only fall back to legacy bind if neither Bind 2 nor inline SM resume occurred
        if (!sasl2Result.bound && !sasl2Result.smResumed) {
          let resumed = false
          if (this.streamResumeHook) {
            resumed = await this.streamResumeHook()
          }
          if (!resumed) {
            const jid = await this.doBind(auth)
            if (jid) this.jid = jid
          }
        }
      } else {
        const mechanisms = hasFeature(this.context.features, "mechanisms", Namespaces.SASL) ?? []
        await doAuth(this, mechanisms, auth, { channelBindings })
        await this.requestFeatures(auth)

        let resumed = false
        if (this.streamResumeHook) {
          resumed = await this.streamResumeHook()
        }

        if (!resumed) {
          const jid = await this.doBind(auth)
          if (jid) this.jid = jid
        }
      }

      this.reconnectAttempt = 0
      this.setStatus(XMPPConnectionState.Connected)
    } catch (error) {
      this.setStatus(XMPPConnectionState.ConnectionFailed)
      this.websocket.close()
      throw error
    }
  }

  async disconnect() {
    this.manualDisconnect = true
    this.clearReconnectTimer()
    this.setStatus(XMPPConnectionState.Disconnecting)
    if (this.websocket.isOpen) {
      this.internalSend(closeStanza())
    }
    this.websocket.close()
  }

  /** Abandon the underlying transport immediately without disabling automatic reconnection (e.g. after keepalive timeout). */
  public abort() {
    if (typeof this.websocket.abort === "function") {
      this.websocket.abort()
    } else {
      this.websocket.close()
    }
  }

  async unsubscribe() {
    this.manualDisconnect = true
    this.clearReconnectTimer()
    for (const cleanup of [...this.cleanups]) {
      cleanup()
    }
    this.cleanups.clear()
  }

  private internalSend(element: XmlElement) {
    this.websocket.send(render(element))
    this.outgoingMessageListeners.emit(element)
  }

  /** Send a non-stanza control element or replayed stanza without triggering outgoing stanza hooks. */
  public sendRaw(element: XmlElement) {
    this.websocket.send(render(element))
  }

  sendMessage(attrs: { to: string; type: string; id?: string }, children?: XmlNode): void {
    this.internalSend(createElement("message", { from: this.jid, ...attrs }, children))
  }

  sendPresence(attrs?: { to?: string; type?: string; from?: string }, children?: XmlNode) {
    let finalChildren = children
    if (!attrs?.type && this.presenceExtensions.length > 0) {
      const extra = this.presenceExtensions.map((fn) => fn()).filter((el): el is XmlElement => el !== undefined)
      if (extra.length > 0) {
        const existing = finalChildren === undefined ? [] : Array.isArray(finalChildren) ? finalChildren : [finalChildren]
        const filteredExtra = extra.filter(
          (ext) => !existing.some((c) => typeof c !== "string" && c.tagName === ext.tagName && c.attrs?.xmlns === ext.attrs?.xmlns)
        )
        finalChildren = [...existing, ...filteredExtra]
      }
    }
    this.internalSend(presenceStanza({ from: this.jid, ...attrs }, finalChildren))
  }
}
