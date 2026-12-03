import { createElement } from "../../xml/createElement"
import type { XmlElement } from "../../xml/xmlElement"
import { Namespaces } from "../namespaces"
import { hasFeature } from "../stream/featureDetection"
import { type XMPPConnection, XMPPConnectionState } from "../XMPPConnection"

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

export class ClientStatePlugin {
  private _state: ClientState = "active"
  private cleanups: Array<() => void> = []
  private unbindVisibility?: () => void

  constructor(private connection: XMPPConnection) {
    // XEP-0352 §4.1: new streams start in the active state
    this.cleanups.push(
      this.connection.onConnectionStatusChange((status) => {
        if (
          status === XMPPConnectionState.Connected ||
          status === XMPPConnectionState.Disconnected ||
          status === XMPPConnectionState.ConnectionFailed
        ) {
          this._state = "active"
        }
      })
    )
  }

  get state(): ClientState {
    return this._state
  }

  /**
   * Returns true if the server advertised `<csi xmlns="urn:xmpp:csi:0"/>` in stream features.
   */
  isSupported(): boolean {
    return hasFeature(this.connection.context.features, "csi", Namespaces.CSI) !== null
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

  dispose(): void {
    this.unbindVisibility?.()
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this._state = "active"
  }
}
