import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import {
  ChatMarkersPlugin,
  chatMarkerElement,
  hasReceiptRequest,
  isMarkable,
  markableElement,
  parseChatMarker,
  parseDeliveryReceipt,
  receiptReceivedElement,
  receiptRequestElement,
} from "./ChatMarkersPlugin"

class FakeWebsocket {
  private _status$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Open)
  private _message$ = new Subject<string>()
  public sent: string[] = []

  get connectionStatus$() {
    return this._status$.asObservable()
  }

  get message$() {
    return this._message$.asObservable()
  }

  get isOpen() {
    return this._status$.value === ConnectionStatus.Open
  }

  connect() {
    this._status$.next(ConnectionStatus.Open)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    this._status$.next(ConnectionStatus.Closed)
  }

  receive(xml: string) {
    this._message$.next(xml)
  }
}

describe("ChatMarkersPlugin (XEP-0333 & XEP-0184)", () => {
  it("builds marker & receipt elements and advertises features in DiscoPlugin", async () => {
    expect(render(markableElement())).toBe('<markable xmlns="urn:xmpp:chat-markers:0"/>')
    expect(render(chatMarkerElement("displayed", "m1"))).toBe('<displayed xmlns="urn:xmpp:chat-markers:0" id="m1"/>')
    expect(render(receiptRequestElement())).toBe('<request xmlns="urn:xmpp:receipts"/>')
    expect(render(receiptReceivedElement("m2"))).toBe('<received xmlns="urn:xmpp:receipts" id="m2"/>')

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const markers = new ChatMarkersPlugin(conn, { disco })

    await disco.ready
    const features = disco.getOwnCapabilities().features
    expect(features).toContain(Namespaces.CHAT_MARKERS)
    expect(features).toContain(Namespaces.RECEIPTS)

    markers.dispose()
    disco.dispose()
  })

  it("sends chat markers (with XEP-0334 <store/> for displayed) and delivery receipts", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const markers = new ChatMarkersPlugin(conn)

    markers.sendMarker("bob@example.com", "displayed", "msg-42")
    expect(ws.sent[0]).toContain('<displayed xmlns="urn:xmpp:chat-markers:0" id="msg-42"/>')
    expect(ws.sent[0]).toContain('<store xmlns="urn:xmpp:hints"/>')

    markers.sendMarker("bob@example.com", "received", "msg-43")
    expect(ws.sent[1]).toContain('<received xmlns="urn:xmpp:chat-markers:0" id="msg-43"/>')
    expect(ws.sent[1]).not.toContain("<store")

    markers.sendReceipt("bob@example.com/phone", "msg-44")
    expect(ws.sent[2]).toContain('<received xmlns="urn:xmpp:receipts" id="msg-44"/>')

    markers.dispose()
  })

  it("parses inbound markers & receipts, ignores error messages, and supports autoSendReceipts", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const onMarker = vi.fn()
    const onReceipt = vi.fn()
    const markers = new ChatMarkersPlugin(conn, { autoSendReceipts: true, onMarker, onReceipt })

    // Markable and receipt request detection
    const incoming = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat" id="msg-99"><body>Hi</body><markable xmlns="urn:xmpp:chat-markers:0"/><request xmlns="urn:xmpp:receipts"/></message>'
    )
    expect(isMarkable(incoming)).toBe(true)
    expect(hasReceiptRequest(incoming)).toBe(true)

    // Auto-reply receipt on incoming message with <request/>
    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat" id="msg-99"><body>Hi</body><request xmlns="urn:xmpp:receipts"/></message>'
    )
    expect(ws.sent).toHaveLength(1)
    expect(ws.sent[0]).toContain('to="bob@example.com/phone"')
    expect(ws.sent[0]).toContain('<received xmlns="urn:xmpp:receipts" id="msg-99"/>')

    // Incoming chat marker
    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat"><displayed xmlns="urn:xmpp:chat-markers:0" id="alice-1"/></message>'
    )
    expect(onMarker).toHaveBeenCalledTimes(1)
    expect(onMarker.mock.calls[0][0]).toMatchObject({
      from: "bob@example.com/phone",
      type: "displayed",
      messageId: "alice-1",
    })

    // Incoming delivery receipt
    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat"><received xmlns="urn:xmpp:receipts" id="alice-2"/></message>'
    )
    expect(onReceipt).toHaveBeenCalledTimes(1)
    expect(onReceipt.mock.calls[0][0]).toMatchObject({
      from: "bob@example.com/phone",
      messageId: "alice-2",
    })

    // Error messages are ignored
    const errMsg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com" type="error" id="err-1"><displayed xmlns="urn:xmpp:chat-markers:0" id="x"/><received xmlns="urn:xmpp:receipts" id="y"/><request xmlns="urn:xmpp:receipts"/></message>'
    )
    expect(parseChatMarker(errMsg)).toBeUndefined()
    expect(parseDeliveryReceipt(errMsg)).toBeUndefined()
    expect(hasReceiptRequest(errMsg)).toBe(false)

    markers.dispose()
  })
})
