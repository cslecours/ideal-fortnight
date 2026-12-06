import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { buildCapabilities, toVerHash } from "../disco/caps/capabilities"
import { capabilitiesCache } from "../disco/caps/capabilitiesCache"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { ChatStatesPlugin, chatStateElement, parseChatState } from "./ChatStatesPlugin"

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

describe("ChatStatesPlugin (XEP-0085)", () => {
  it("builds chatStateElement() and registers chatstates feature in DiscoPlugin", async () => {
    expect(render(chatStateElement("active"))).toBe('<active xmlns="http://jabber.org/protocol/chatstates"/>')
    expect(render(chatStateElement("composing"))).toBe('<composing xmlns="http://jabber.org/protocol/chatstates"/>')

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const chatStates = new ChatStatesPlugin(conn, { disco })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(Namespaces.CHATSTATES)

    chatStates.dispose()
    disco.dispose()
  })

  it("parses incoming chat states, ignores error messages, and emits onChatState events", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const onChatState = vi.fn()
    const chatStates = new ChatStatesPlugin(conn, { onChatState })

    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat"><composing xmlns="http://jabber.org/protocol/chatstates"/></message>'
    )
    expect(onChatState).toHaveBeenCalledTimes(1)
    expect(onChatState.mock.calls[0][0]).toMatchObject({
      from: "bob@example.com/phone",
      state: "composing",
      type: "chat",
      hasBody: false,
    })

    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat"><body>Hello!</body><active xmlns="http://jabber.org/protocol/chatstates"/></message>'
    )
    expect(onChatState).toHaveBeenCalledTimes(2)
    expect(onChatState.mock.calls[1][0]).toMatchObject({
      state: "active",
      hasBody: true,
    })

    // Error messages are ignored
    const errMsg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com" type="error"><composing xmlns="http://jabber.org/protocol/chatstates"/></message>'
    )
    expect(parseChatState(errMsg)).toBeUndefined()

    chatStates.dispose()
  })

  it("sends standalone notifications with <no-store/> and skips peers known not to support XEP-0085", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const chatStates = new ChatStatesPlugin(conn, { disco, checkPeerSupport: true })

    // Cache a peer capability set WITHOUT chatstates
    const noChatStatesCaps = buildCapabilities([{ category: "client", type: "pc", name: "Minimal" }], [Namespaces.DISCO_INFO])
    const noVer = await toVerHash(noChatStatesCaps)
    capabilitiesCache.set(noVer, noChatStatesCaps)

    ws.receive(
      `<presence xmlns="jabber:client" from="minimal@example.com/pc" to="alice@example.com/web"><c xmlns="http://jabber.org/protocol/caps" hash="sha-1" node="https://minimal.example" ver="${noVer}"/></presence>`
    )

    // Suppressed for peer whose cached caps lack XEP-0085
    expect(chatStates.sendNotification("minimal@example.com/pc", "composing")).toBe(false)
    expect(ws.sent).toHaveLength(0)

    // Allowed for peer without negative caps
    expect(chatStates.sendNotification("bob@example.com", "composing")).toBe(true)
    expect(ws.sent).toHaveLength(1)
    expect(ws.sent[0]).toContain('<composing xmlns="http://jabber.org/protocol/chatstates"/>')
    expect(ws.sent[0]).toContain('<no-store xmlns="urn:xmpp:hints"/>')

    // sendNotificationIfSupported respects active disco check
    expect(await chatStates.sendNotificationIfSupported("minimal@example.com/pc", "paused")).toBe(false)
    expect(ws.sent).toHaveLength(1)

    chatStates.dispose()
    disco.dispose()
  })
})
