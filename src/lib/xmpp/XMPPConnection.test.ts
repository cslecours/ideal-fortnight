import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../websocket/websocket"
import { ConnectionStatus } from "../websocket/websocket.models"
import { createElement } from "../xml/createElement"
import { parseXml } from "../xml/parseXml"
import { RosterPlugin } from "./roster/RosterPlugin"
import { computeBackoffDelay, XMPPConnection, XMPPConnectionState } from "./XMPPConnection"
import { SASLError, StanzaError, StreamError } from "./xmpp.errors"

class FakeWebsocket {
  private _status$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Closed)
  private _message$ = new Subject<string>()
  public sent: string[] = []
  public closedCount = 0
  public abortedCount = 0
  public connectCount = 0
  public openOnConnect = true
  public failOnConnect = false

  get connectionStatus$() {
    return this._status$.asObservable()
  }

  get message$() {
    return this._message$.asObservable()
  }

  get isOpen() {
    return this._status$.value === ConnectionStatus.Open
  }

  connect(_url: string | URL, _protocols: string[]) {
    this.connectCount++
    this._status$.next(ConnectionStatus.Connecting)
    queueMicrotask(() => {
      if (this.failOnConnect) {
        this._status$.next(ConnectionStatus.Failed)
      } else if (this.openOnConnect) {
        this._status$.next(ConnectionStatus.Open)
      }
    })
  }

  send(data: string) {
    if (!this.isOpen) {
      throw new Error("Socket is not open")
    }
    this.sent.push(data)
  }

  close() {
    this.closedCount++
    if (this._status$.value !== ConnectionStatus.Closed) {
      this._status$.next(ConnectionStatus.Closed)
    }
  }

  abort() {
    this.abortedCount++
    if (this._status$.value !== ConnectionStatus.Closed) {
      this._status$.next(ConnectionStatus.Closed)
    }
  }

  receive(xml: string) {
    this._message$.next(xml)
  }
}

async function flushMicrotasks(count = 5) {
  for (let i = 0; i < count; i++) {
    await Promise.resolve()
  }
}

describe("XMPPConnection", () => {
  it("completes full RFC 7395 / 6120 connect handshake and sends <close/> on disconnect", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const states: XMPPConnectionState[] = []
    conn.onConnectionStatusChange((s) => states.push(s))

    const connectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret", resource: "web" },
    })

    await flushMicrotasks()
    expect(ws.sent[0]).toContain('<open xmlns="urn:ietf:params:xml:ns:xmpp-framing" to="example.com"')

    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
    )
    await flushMicrotasks()
    expect(ws.sent[1]).toContain('<auth xmlns="urn:ietf:params:xml:ns:xmpp-sasl" mechanism="PLAIN">')

    ws.receive('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')
    await flushMicrotasks()
    expect(ws.sent[2]).toContain('<open xmlns="urn:ietf:params:xml:ns:xmpp-framing" to="example.com"')

    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/></stream:features>'
    )
    await flushMicrotasks()
    const bindIq = parseXml(ws.sent[3])
    const bindId = bindIq.getAttribute("id")
    expect(ws.sent[3]).toContain("<resource>web</resource>")

    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${bindId}"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><jid>alice@example.com/web</jid></bind></iq>`
    )
    await connectPromise

    expect(conn.jid).toBe("alice@example.com/web")
    expect(states).toContain(XMPPConnectionState.Connected)

    await conn.disconnect()
    expect(ws.sent.at(-1)).toBe('<close xmlns="urn:ietf:params:xml:ns:xmpp-framing"/>')
    expect(states.at(-1)).toBe(XMPPConnectionState.Disconnected)
  })

  it("rejects connect() and enters ConnectionFailed when WebSocket fails", async () => {
    const ws = new FakeWebsocket()
    ws.failOnConnect = true
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const states: XMPPConnectionState[] = []
    conn.onConnectionStatusChange((s) => states.push(s))

    await expect(
      conn.connect({
        url: "wss://example.com/ws",
        auth: { domain: "example.com", authcid: "alice", pass: "secret" },
      })
    ).rejects.toThrow("WebSocket connection failed")

    expect(states).toContain(XMPPConnectionState.ConnectionFailed)
  })

  it("rejects connect() with SASLError when no supported mechanism is advertised", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)

    const connectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret" },
    })

    await flushMicrotasks()
    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>EXTERNAL</mechanism></mechanisms></stream:features>'
    )

    await expect(connectPromise).rejects.toBeInstanceOf(SASLError)
    expect(ws.closedCount).toBeGreaterThan(0)
  })

  it("handles inbound <stream:error> by notifying listeners, rejecting pending requests, and closing", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const streamErrors: StreamError[] = []
    conn.onStreamError((e) => streamErrors.push(e))

    const connectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret" },
    })

    await flushMicrotasks()
    ws.receive(
      '<stream:error xmlns:stream="http://etherx.jabber.org/streams"><host-unknown xmlns="urn:ietf:params:xml:ns:xmpp-streams"/><text xmlns="urn:ietf:params:xml:ns:xmpp-streams">Unknown host</text></stream:error>'
    )

    await expect(connectPromise).rejects.toBeInstanceOf(StreamError)
    expect(streamErrors).toHaveLength(1)
    expect(streamErrors[0].condition).toBe("host-unknown")
    expect(streamErrors[0].text).toBe("Unknown host")
    expect(ws.closedCount).toBeGreaterThan(0)
  })

  it("closes cleanly on inbound <close/> without echoing <close/>", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    ws.connect("wss://example.com/ws", ["xmpp"])
    await flushMicrotasks()

    ws.receive('<close xmlns="urn:ietf:params:xml:ns:xmpp-framing"/>')
    await flushMicrotasks()

    expect(ws.closedCount).toBe(1)
    expect(ws.sent).toHaveLength(0)
    await conn.unsubscribe()
  })

  it("routes inbound IQs to registered handlers and replies service-unavailable when unhandled", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    ws.connect("wss://example.com/ws", ["xmpp"])
    await flushMicrotasks()

    // Unhandled IQ get -> service-unavailable
    ws.receive('<iq xmlns="jabber:client" type="get" id="ping-1" from="example.com"><ping xmlns="urn:xmpp:ping"/></iq>')
    await flushMicrotasks()
    const errReply = parseXml(ws.sent[0])
    expect(errReply.getAttribute("type")).toBe("error")
    expect(errReply.getAttribute("id")).toBe("ping-1")
    expect(errReply.getAttribute("to")).toBe("example.com")
    expect(errReply.getElementsByTagName("service-unavailable").length).toBe(1)

    // Registered IQ handler -> result
    const unregister = conn.registerIqHandler({ type: "get", childTagName: "ping", xmlns: "urn:xmpp:ping" }, () => undefined)
    ws.receive('<iq xmlns="jabber:client" type="get" id="ping-2" from="example.com"><ping xmlns="urn:xmpp:ping"/></iq>')
    await flushMicrotasks()
    const okReply = parseXml(ws.sent[1])
    expect(okReply.getAttribute("type")).toBe("result")
    expect(okReply.getAttribute("id")).toBe("ping-2")
    unregister()

    // Handler throwing StanzaError -> error with matching condition
    conn.registerIqHandler({ type: "get", xmlns: "urn:example:fail" }, () => {
      throw new StanzaError("auth", "forbidden")
    })
    ws.receive('<iq xmlns="jabber:client" type="get" id="fail-1" from="bob@example.com"><q xmlns="urn:example:fail"/></iq>')
    await flushMicrotasks()
    const customErr = parseXml(ws.sent[2])
    expect(customErr.getAttribute("type")).toBe("error")
    expect(customErr.getElementsByTagName("forbidden").length).toBe(1)

    // Roster push -> result reply and state update
    const roster = new RosterPlugin(conn)
    const onPush = vi.fn()
    roster.onRosterPush(onPush)
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-1"><query xmlns="jabber:iq:roster"><item jid="bob@example.com" name="Bob" subscription="both"/></query></iq>'
    )
    await flushMicrotasks()
    expect(onPush).toHaveBeenCalledTimes(1)
    const pushReply = parseXml(ws.sent[3])
    expect(pushReply.getAttribute("type")).toBe("result")
    expect(pushReply.getAttribute("id")).toBe("push-1")
  })

  it("times out sendIq when server does not respond", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    ws.connect("wss://example.com/ws", ["xmpp"])
    await flushMicrotasks()

    await expect(conn.sendIq("get", { to: "example.com" }, createElement("ping", { xmlns: "urn:xmpp:ping" }), 20)).rejects.toThrow()
  })

  it("rejects sendAsync immediately when the transport aborts or closes without msTimeout", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    ws.connect("wss://example.com/ws", ["xmpp"])
    await flushMicrotasks()

    const pending = conn.sendAsync(createElement("ping", { xmlns: "urn:xmpp:ping" }), () => null)
    conn.abort()
    await expect(pending).rejects.toThrow("XMPP transport closed while awaiting response")
    await conn.unsubscribe()
  })

  it("computes randomized truncated binary exponential backoff", () => {
    expect(computeBackoffDelay(0, 1000, 60000, () => 0.5)).toBe(500)
    expect(computeBackoffDelay(3, 1000, 60000, () => 0.5)).toBe(4000)
    expect(computeBackoffDelay(10, 1000, 60000, () => 0.999)).toBe(59940)
  })

  it("auto-discovers WebSocket URL via XEP-0156 when connect({ url }) is omitted", async () => {
    const ws = new FakeWebsocket()
    const connectSpy = vi.spyOn(ws, "connect")
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => "application/jrd+json" },
      text: async () =>
        JSON.stringify({
          links: [{ rel: "urn:xmpp:alt-connections:websocket", href: "wss://discovered.example.com/ws" }],
        }),
    }))

    const connectPromise = conn.connect({
      auth: { domain: "example.com", authcid: "alice", pass: "secret" },
      discovery: { fetch: mockFetch as unknown as typeof fetch },
    })

    await flushMicrotasks(10)
    expect(connectSpy).toHaveBeenCalledWith("wss://discovered.example.com/ws", ["xmpp"])
    expect(ws.sent[0]).toContain('<open xmlns="urn:ietf:params:xml:ns:xmpp-framing" to="example.com"')

    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
    )
    await flushMicrotasks()
    ws.receive('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')
    await flushMicrotasks()
    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/></stream:features>'
    )
    await flushMicrotasks()
    const bindId = parseXml(ws.sent[3]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${bindId}"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><jid>alice@example.com/auto</jid></bind></iq>`
    )
    await connectPromise
    expect(conn.jid).toBe("alice@example.com/auto")
    await conn.disconnect()
  })

  it("aborts transport via websocket.abort() and retries reconnection after a failed attempt", async () => {
    vi.useFakeTimers()
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.5)
    try {
      const ws = new FakeWebsocket()
      const conn = new XMPPConnection(ws as unknown as Websocket)

      const connectPromise = conn.connect({
        url: "wss://example.com/ws",
        reconnect: { initialDelayMs: 50, maxDelayMs: 100, maxAttempts: 3 },
        auth: { domain: "example.com", authcid: "alice", pass: "secret", resource: "web" },
      })

      await flushMicrotasks()
      ws.receive(
        '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
      )
      await flushMicrotasks()
      ws.receive('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')
      await flushMicrotasks()
      ws.receive(
        '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/></stream:features>'
      )
      await flushMicrotasks()
      const bindId = parseXml(ws.sent[3]).getAttribute("id")
      ws.receive(
        `<iq xmlns="jabber:client" type="result" id="${bindId}"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><jid>alice@example.com/web</jid></bind></iq>`
      )
      await connectPromise

      // Force the first reconnect attempt to fail, then verify a second reconnect attempt is still scheduled
      ws.failOnConnect = true
      conn.abort()
      expect(ws.abortedCount).toBe(1)

      await vi.advanceTimersToNextTimerAsync()
      await flushMicrotasks()
      expect(ws.connectCount).toBe(2)

      ws.failOnConnect = false
      await vi.advanceTimersToNextTimerAsync()
      await flushMicrotasks()
      expect(ws.connectCount).toBe(3)

      await conn.disconnect()
    } finally {
      randomSpy.mockRestore()
      vi.useRealTimers()
    }
  })
})
