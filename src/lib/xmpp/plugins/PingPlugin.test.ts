import { BehaviorSubject, Subject } from "rxjs"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/discoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { PingPlugin, pingElement } from "./PingPlugin"

class FakeWebsocket {
  private _status$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Open)
  private _message$ = new Subject<string>()
  public sent: string[] = []
  public closedCount = 0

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
    this.closedCount++
    if (this._status$.value !== ConnectionStatus.Closed) {
      this._status$.next(ConnectionStatus.Closed)
    }
  }

  receive(xml: string) {
    this._message$.next(xml)
  }
}

describe("PingPlugin (XEP-0199)", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("builds <ping xmlns='urn:xmpp:ping'/> and registers feature in DiscoPlugin", async () => {
    expect(render(pingElement())).toBe('<ping xmlns="urn:xmpp:ping"/>')

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const ping = new PingPlugin(conn, { disco })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(Namespaces.PING)

    ping.dispose()
    disco.dispose()
  })

  it("responds to incoming server ping IQ get with empty <iq type='result'/>", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const ping = new PingPlugin(conn)

    ws.receive(
      '<iq xmlns="jabber:client" type="get" from="example.com" to="alice@example.com/web" id="c2s-1"><ping xmlns="urn:xmpp:ping"/></iq>'
    )
    await Promise.resolve()

    expect(ws.sent).toHaveLength(1)
    const reply = parseXml(ws.sent[0])
    expect(reply.tagName).toBe("iq")
    expect(reply.getAttribute("type")).toBe("result")
    expect(reply.getAttribute("id")).toBe("c2s-1")
    expect(reply.getAttribute("to")).toBe("example.com")
    expect(reply.childNodes.length).toBe(0)

    ping.dispose()
  })

  it("sends ping() and resolves with round-trip time in ms", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    let currentTime = 1_000
    const ping = new PingPlugin(conn, { now: () => currentTime })

    const promise = ping.ping("example.com")
    const req = parseXml(ws.sent[0])
    expect(req.getAttribute("type")).toBe("get")
    expect(req.getAttribute("to")).toBe("example.com")
    expect(ws.sent[0]).toContain('<ping xmlns="urn:xmpp:ping"/>')

    currentTime = 1_042
    ws.receive(`<iq xmlns="jabber:client" type="result" from="example.com" id="${req.getAttribute("id")}"/>`)

    const rtt = await promise
    expect(rtt).toBe(42)

    ping.dispose()
  })

  it("throws StanzaError when ping() receives an IQ error response", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const ping = new PingPlugin(conn)

    const promise = ping.ping("ghost@example.com")
    const id = parseXml(ws.sent[0]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="error" from="ghost@example.com" id="${id}"><error type="cancel"><service-unavailable xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>`
    )

    await expect(promise).rejects.toBeInstanceOf(StanzaError)
    ping.dispose()
  })

  it("runs periodic keepalive and aborts connection after consecutive timeouts", async () => {
    vi.useFakeTimers()
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    conn.context.domain = "example.com"

    const onTimeout = vi.fn()
    const ping = new PingPlugin(conn, {
      intervalMs: 1_000,
      timeoutMs: 200,
      maxMissedPings: 2,
      autoStart: false,
      onTimeout,
    })

    ping.startKeepalive()
    expect(ping.isKeepaliveRunning).toBe(true)

    // First keepalive tick + timeout
    await vi.advanceTimersByTimeAsync(1_000)
    expect(ws.sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(onTimeout.mock.calls[0][0]).toBe(1)
    expect(ws.closedCount).toBe(0)

    // Second keepalive tick + timeout -> aborts transport
    await vi.advanceTimersByTimeAsync(800)
    expect(ws.sent).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(200)
    expect(onTimeout).toHaveBeenCalledTimes(2)
    expect(onTimeout.mock.calls[1][0]).toBe(2)
    expect(ws.closedCount).toBe(1)
    expect(ping.isKeepaliveRunning).toBe(false)

    ping.dispose()
  })
})
