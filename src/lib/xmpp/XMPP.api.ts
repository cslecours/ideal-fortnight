import type { XmlAttributes, XmlElement, XmlNode } from "../xml/xmlElement.js"
import type { Sasl2Result } from "./auth/sasl2.js"
import type { IqStanzaAttrs } from "./stanza.js"
import type { featureDetection } from "./stream/featureDetection.js"
import type { XMPPConnectionState } from "./XMPPConnection.js"
import type { StreamError } from "./xmpp.errors.js"

export interface StanzaFilter {
  tagName: string
  xmlns?: string
}

export interface IqHandlerCriteria {
  type?: "get" | "set"
  childTagName?: string
  xmlns: string
}

export type IqHandler = (iq: Element, child: Element) => XmlNode | undefined | Promise<XmlNode | undefined> | void

export interface XMPPPluginAPI {
  jid?: string
  context: { domain?: string; features?: ReturnType<typeof featureDetection>; sasl2Result?: Sasl2Result }
  sendAsync<T>(element: XmlElement, mapFilter: (e: Element) => T | null, msTimeout?: number): Promise<NonNullable<T>>
  sendRaw(element: XmlElement): void
  sendMessage(attrs: { to: string; type: string; id?: string }, children?: XmlNode): void
  sendPresence(attrs?: { to?: string; type?: string; from?: string }, children?: XmlNode): void
  /** Send an IQ `get`/`set` stanza and resolve with the `<iq type="result"/>` element (rejecting with `StanzaError` on `<iq type="error"/>`). */
  sendIq(type: "set" | "get", attrs: Omit<IqStanzaAttrs, "id"> & XmlAttributes, stanza: XmlElement, msTimeout?: number): Promise<Element>
  abort(): void
  on(criteria: StanzaFilter | StanzaFilter[], callback: (e: Element) => void | XmlElement): () => void
  onOutgoingMessage(criteria: StanzaFilter | StanzaFilter[], callback: (e: XmlElement) => void): () => void
  registerIqHandler(criteria: IqHandlerCriteria, handler: IqHandler): () => void
  registerPresenceExtension(provider: () => XmlElement | undefined): () => void
  registerStreamResumeHook(hook: () => Promise<boolean>): () => void
  onStreamError(callback: (error: StreamError) => void): () => void
  onConnectionStatusChange(callback: (status: XMPPConnectionState) => void): () => void
}
