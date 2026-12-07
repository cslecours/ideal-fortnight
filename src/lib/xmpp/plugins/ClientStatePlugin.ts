import { createElement } from "../../xml/createElement.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { parseSasl2Feature } from "../auth/sasl2.js"
import { BaseXMPPPlugin } from "../BasePlugin.js"
import { Namespaces } from "../namespaces.js"
import { hasFeature } from "../stream/featureDetection.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { XMPPConnectionState } from "../XMPPConnection.js"

// XEP-0352: Client State Indication — https://xmpp.org/extensions/xep-0352.html

export type ClientState = "active" | "inactive"

export interface VisibilityDocument {
  readonly visibilityState: string
  addEventListener(type: "visibilitychange", listener: () => void): void
  removeEventListener(type: "visibilitychange", listener: () => void): void
}

export function csiActiveElement(): XmlElement {
  return createElement("active", { xmlns: Namespaces.CSI })
}

export function csiInactiveElement(): XmlElement {
  return createElement("inactive", { xmlns: Namespaces.CSI })
}

export class ClientStatePlugin extends BaseXMPPPlugin {
  private _state: ClientState = "active"
  private unbindVisibility?: () => void

  constructor(private connection: XMPPPluginAPI) {
    super()
    // XEP-0352 §4.1: new streams start active unless SASL 2 Bind 2 enabled CSI inline as inactive
    this.addCleanup(
      this.connection.onConnectionStatusChange((status) => {
        if (status === XMPPConnectionState.Connected) {
          this._state = this.connection.context.sasl2Result?.csiInactive ? "inactive" : "active"
        } else if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
          this._state = "active"
        }
      })
    )
  }

  get state(): ClientState {
    return this._state
  }

  /**
   * Returns true if the server advertised `<csi xmlns="urn:xmpp:csi:0"/>` in stream features
   * or as a XEP-0386 Bind 2 inline feature.
   */
  isSupported(): boolean {
    if (hasFeature(this.connection.context.features, "csi", Namespaces.CSI) !== null) {
      return true
    }
    if (this.connection.context.sasl2Result?.csiInactive) {
      return true
    }
    return parseSasl2Feature(this.connection.context.features)?.inline.bind2Features.includes(Namespaces.CSI) ?? false
  }

  /**
   * Inform the server that the client is active. Returns true if the indicator was sent.
   */
  setActive(): boolean {
    if (!this.isSupported()) {
      return false
    }
    this._state = "active"
    this.connection.sendRaw(csiActiveElement())
    return true
  }

  /**
   * Inform the server that the client is inactive. Returns true if the indicator was sent.
   */
  setInactive(): boolean {
    if (!this.isSupported()) {
      return false
    }
    this._state = "inactive"
    this.connection.sendRaw(csiInactiveElement())
    return true
  }

  /**
   * Bind to the browser Page Visibility API (`visibilitychange`) to automatically send
   * `<inactive/>` when hidden and `<active/>` when visible. Returns an unbind function.
   */
  bindDocumentVisibility(doc?: VisibilityDocument): () => void {
    this.unbindVisibility?.()
    const targetDoc = doc ?? (typeof globalThis.document !== "undefined" ? (globalThis.document as VisibilityDocument) : undefined)
    if (!targetDoc) {
      return () => {}
    }

    const syncVisibility = () => {
      if (targetDoc.visibilityState === "hidden") {
        this.setInactive()
      } else {
        this.setActive()
      }
    }

    targetDoc.addEventListener("visibilitychange", syncVisibility)
    const cleanup = () => {
      targetDoc.removeEventListener("visibilitychange", syncVisibility)
      if (this.unbindVisibility === cleanup) {
        this.unbindVisibility = undefined
      }
    }
    this.unbindVisibility = cleanup
    return cleanup
  }

  protected override onDispose(): void {
    this.unbindVisibility?.()
    this._state = "active"
  }
}
