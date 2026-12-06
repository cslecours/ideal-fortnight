import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { MucSubPlugin, parseMucSubEvents } from "./MucSubPlugin"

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

describe("MucSubPlugin (urn:xmpp:mucsub:0)", () => {
  it("subscribes with default messages node or custom node list, unsubscribes, and lists subscriptions", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const mucSub = new MucSubPlugin(conn, { mucDomain: "conference.example.com" })

    // Default node (messages)
    const subDefault = mucSub.subscribeToMucSub("dev@conference.example.com", "alice")
    const req1 = parseXml(ws.sent[0])
    expect(req1.getAttribute("to")).toBe("dev@conference.example.com")
    expect(ws.sent[0]).toContain('xmlns="urn:xmpp:mucsub:0"')
    expect(ws.sent[0]).toContain('nick="alice"')
    expect(ws.sent[0]).toContain('node="urn:xmpp:mucsub:nodes:messages"')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${req1.getAttribute("id")}"/>`)
    await subDefault

    // Custom multiple nodes
    const subCustom = mucSub.subscribeToMucSub("dev@conference.example.com", "alice", ["messages", "subject", "presence"])
    const req2 = parseXml(ws.sent[1])
    expect(ws.sent[1]).toContain('node="urn:xmpp:mucsub:nodes:messages"')
    expect(ws.sent[1]).toContain('node="urn:xmpp:mucsub:nodes:subject"')
    expect(ws.sent[1]).toContain('node="urn:xmpp:mucsub:nodes:presence"')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${req2.getAttribute("id")}"/>`)
    await subCustom

    // Unsubscribe
    const unsub = mucSub.unsubscribeFromMucSub("dev@conference.example.com")
    const req3 = parseXml(ws.sent[2])
    expect(ws.sent[2]).toContain('<unsubscribe xmlns="urn:xmpp:mucsub:0"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${req3.getAttribute("id")}"/>`)
    await unsub

    // Query subscriptions
    const subs = mucSub.getSubscriptions()
    const req4 = parseXml(ws.sent[3])
    expect(req4.getAttribute("to")).toBe("conference.example.com")
    expect(ws.sent[3]).toContain('<subscriptions xmlns="urn:xmpp:mucsub:0"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${req4.getAttribute("id")}"><subscriptions xmlns="urn:xmpp:mucsub:0"/></iq>`)
    await subs

    mucSub.dispose()
  })

  it("rejects with StanzaError when the server returns an IQ error", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const mucSub = new MucSubPlugin(conn, { mucDomain: "conference.example.com" })

    const promise = mucSub.subscribeToMucSub("private@conference.example.com", "alice")
    const req = parseXml(ws.sent[0])
    ws.receive(
      `<iq xmlns="jabber:client" type="error" id="${req.getAttribute("id")}">` +
        '<error type="auth"><forbidden xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>'
    )

    await expect(promise).rejects.toBeInstanceOf(StanzaError)
    mucSub.dispose()
  })

  it("unwraps inbound MucSub <event> messages and dispatches to onEvent listeners", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const mucSub = new MucSubPlugin(conn, { mucDomain: "conference.example.com" })

    const onEvent = vi.fn()
    mucSub.onEvent(onEvent)

    // Standard ejabberd PubSub-wrapped MucSub message
    ws.receive(
      '<message xmlns="jabber:client" from="dev@conference.example.com" to="alice@example.com/web">' +
        '<event xmlns="http://jabber.org/protocol/pubsub#event">' +
        '<items node="urn:xmpp:mucsub:nodes:messages">' +
        '<item id="item-42">' +
        '<message xmlns="jabber:client" from="dev@conference.example.com/bob" to="alice@example.com" type="groupchat" id="m-1">' +
        "<body>Hello via MucSub</body>" +
        "</message>" +
        "</item>" +
        "</items>" +
        "</event>" +
        "</message>"
    )

    // Direct urn:xmpp:mucsub:0 event wrapper for subject node
    const directEvents = parseMucSubEvents(
      parseXml(
        '<message xmlns="jabber:client" from="dev@conference.example.com" to="alice@example.com/web">' +
          '<event xmlns="urn:xmpp:mucsub:0">' +
          '<items node="urn:xmpp:mucsub:nodes:subject">' +
          '<item id="subj-1">' +
          '<message xmlns="jabber:client" from="dev@conference.example.com/admin" type="groupchat"><subject>Sprint 4</subject></message>' +
          "</item>" +
          "</items>" +
          "</event>" +
          "</message>"
      )
    )

    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent.mock.calls[0][0]).toMatchObject({
      roomJid: "dev@conference.example.com",
      node: "messages",
      itemId: "item-42",
      message: {
        from: "dev@conference.example.com/bob",
        to: "alice@example.com",
        id: "m-1",
        type: "groupchat",
        nick: "bob",
        body: "Hello via MucSub",
      },
    })

    expect(directEvents).toHaveLength(1)
    expect(directEvents[0]).toMatchObject({
      roomJid: "dev@conference.example.com",
      node: "subject",
      itemId: "subj-1",
      message: { nick: "admin", subject: "Sprint 4" },
    })

    mucSub.dispose()
  })
})
