import type { XmlAttributes, XmlElement, XmlNode } from "../xml/xmlElement"
import type { IqStanzaAttrs } from "./stanza"
import type { featureDetection } from "./stream/featureDetection"
import type { XMPPConnectionState } from "./XMPPConnection"
import type { StreamError } from "./xmpp.errors"

export interface IqHandlerCriteria {
  type?: "get" | "set"
  childTagName?: string
  xmlns: string
}

export type IqHandler = (iq: Element, child: Element) => XmlNode | undefined | Promise<XmlNode | undefined> | void

export interface XMPPPluginAPI {
  jid?: string
  context: { domain?: string; features?: ReturnType<typeof featureDetection> }
  sendAsync<T>(element: XmlElement, mapFilter: (e: Element) => T | null, msTimeout?: number): Promise<NonNullable<T>>
  sendMessage(attrs: { to: string; type: string; id?: string }, children?: XmlNode): void
  sendPresence(attrs?: { to?: string; type?: string }, children?: XmlNode): void
  /** Send an IQ `get`/`set` stanza and resolve with the `<iq type="result"/>` element (rejecting with `StanzaError` on `<iq type="error"/>`). */
  sendIq(type: "set" | "get", attrs: Omit<IqStanzaAttrs, "id"> & XmlAttributes, stanza: XmlElement, msTimeout?: number): Promise<Element>
  on(filter: { tagName: string; xmlns?: string }, callback: (e: Element) => void | XmlElement): () => void
  registerIqHandler(criteria: IqHandlerCriteria, handler: IqHandler): () => void
  registerPresenceExtension(provider: () => XmlElement | undefined): () => void
  onStreamError(callback: (error: StreamError) => void): () => void
  onConnectionStatusChange(callback: (status: XMPPConnectionState) => void): () => void
}
