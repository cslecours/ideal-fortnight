import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { createElement } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import { XMPPConnection, XMPPConnectionState } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import {
  incrementHandledCount,
  parseSmEnabled,
  parseSmFailed,
  SM_NAMESPACE,
  StreamManagementPlugin,
  withStreamManagement,
} from "./StreamManagementPlugin"

class FakeWebsocket {
  private _status$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Closed)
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
    this._status$.next(ConnectionStatus.Connecting)
    queueMicrotask(() => {
      this._status$.next(ConnectionStatus.Open)
    })
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    if (this._status$.value !== ConnectionStatus.Closed) {
      this._status$.next(ConnectionStatus.Closed)
    }
  }

  dropConnection() {
    this._status$.next(ConnectionStatus.Closed)
  }

  receive(xml: string) {
    this._message$.next(xml)
  }
}

async function flush(count = 6) {
  for (let i = 0; i < count; i++) {
    await Promise.resolve()
  }
}

async function connectAndEnableSm(ws: FakeWebsocket, conn: XMPPConnection, smId = "sm-session-1") {
  const connectPromise = conn.connect({
    url: "wss://example.com/ws",
    auth: { domain: "example.com", authcid: "alice", pass: "secret", resource: "web" },
  })
  await flush()
  ws.receive(
    '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
  )
  await flush()
  ws.receive('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')
  await flush()
  ws.receive(
    `<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/><sm xmlns="${SM_NAMESPACE}"/></stream:features>`
  )
  await flush()
  const bindIq = parseXml(ws.sent.at(-1) ?? "")
  ws.receive(
    `<iq xmlns="jabber:client" type="result" id="${bindIq.getAttribute("id")}"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><jid>alice@example.com/web</jid></bind></iq>`
  )
  await connectPromise
  await flush()

  // Answer <enable/>
  expect(ws.sent.at(-1)).toBe(`<enable xmlns="${SM_NAMESPACE}" resume="true"/>`)
  ws.receive(`<enabled xmlns="${SM_NAMESPACE}" id="${smId}" resume="true" max="300"/>`)
  await flush()
}

function createMockConnection(features: { name: string; xmlns: string | null; value: ChildNode[] }[] = []) {
  const incomingHandlers: Array<{
    criteria: { tagName: string; xmlns?: string }[]
    callback: (e: Element) => void | XmlElement
  }> = []
  const outgoingHandlers: Array<{
    criteria: { tagName: string; xmlns?: string }[]
    callback: (e: XmlElement) => void
  }> = []
  const statusHandlers: Array<(status: XMPPConnectionState) => void> = []
  const sent: XmlElement[] = []
  let pendingMapper: ((e: Element) => unknown) | null = null
  let pendingResolve: ((v: unknown) => void) | null = null
  let pendingReject: ((err: unknown) => void) | null = null

  const connection = {
    context: { features },
    on(criteria: { tagName: string; xmlns?: string } | { tagName: string; xmlns?: string }[], callback: (e: Element) => void | XmlElement) {
      incomingHandlers.push({ criteria: Array.isArray(criteria) ? criteria : [criteria], callback })
      return () => {}
    },
    onOutgoingMessage(
      criteria: { tagName: string; xmlns?: string } | { tagName: string; xmlns?: string }[],
      callback: (e: XmlElement) => void
    ) {
      outgoingHandlers.push({ criteria: Array.isArray(criteria) ? criteria : [criteria], callback })
      return () => {}
    },
    onConnectionStatusChange(callback: (status: XMPPConnectionState) => void) {
      statusHandlers.push(callback)
      return () => {}
    },
    registerStreamResumeHook(_hook: () => Promise<boolean>) {
      return () => {}
    },
    sendRaw(stanza: XmlElement) {
      sent.push(stanza)
    },
    sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T | null) {
      sent.push(stanza)
      return new Promise<T>((resolve, reject) => {
        pendingMapper = mapper
        pendingResolve = resolve as (v: unknown) => void
        pendingReject = reject
      })
    },
  }

  const emitIncoming = (xml: string) => {
    const el = parseXml(xml)
    if (pendingMapper) {
      try {
        const mapped = pendingMapper(el)
        if (mapped !== null && mapped !== undefined) {
          const resolve = pendingResolve
          pendingMapper = null
          pendingResolve = null
          pendingReject = null
          resolve?.(mapped)
        }
      } catch (err) {
        const reject = pendingReject
        pendingMapper = null
        pendingResolve = null
        pendingReject = null
        reject?.(err)
      }
    }
    for (const { criteria, callback } of incomingHandlers) {
      const matched = criteria.some(({ tagName, xmlns }) => {
        const tagMatch = !tagName || el.tagName === tagName
        const xmlnsMatch = !xmlns || el.getAttribute("xmlns") === xmlns
        return tagMatch && xmlnsMatch
      })
      if (matched) {
        const reply = callback(el)
        if (reply) {
          sent.push(reply)
        }
      }
    }
  }

  const emitStatus = (status: XMPPConnectionState) => {
    for (const handler of statusHandlers) {
      handler(status)
    }
  }

  return { connection: connection as unknown as XMPPConnection, sent, emitIncoming, emitStatus }
}

describe("StreamManagement", () => {
  it("parses <enabled> with and without max/resume attributes", () => {
    expect(parseSmEnabled(parseXml(`<enabled xmlns="${SM_NAMESPACE}" id="sm-1" resume="true" max="300"/>`))).toEqual({
      enabled: true,
      resume: true,
      id: "sm-1",
      max: 300,
    })

    expect(parseSmEnabled(parseXml(`<enabled xmlns="${SM_NAMESPACE}"/>`))).toEqual({
      enabled: true,
      resume: false,
      id: undefined,
      max: undefined,
    })
  })

  it("parses <failed> stanza error conditions", () => {
    const err = parseSmFailed(
      parseXml(`<failed xmlns="${SM_NAMESPACE}"><unexpected-request xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></failed>`)
    )
    expect(err).toBeInstanceOf(StanzaError)
    expect(err.definedCondition).toBe("unexpected-request")
  })

  it("wraps handled stanza counts modulo 2^32", () => {
    expect(incrementHandledCount(0)).toBe(1)
    expect(incrementHandledCount(0xffffffff)).toBe(0)
  })

  it("counts message, iq, and presence stanzas (not query) and replies to <r/> with h", async () => {
    const { connection, sent, emitIncoming, emitStatus } = createMockConnection([{ name: "sm", xmlns: SM_NAMESPACE, value: [] }])
    withStreamManagement(connection)

    // Ignored before SM is enabled
    emitIncoming(`<message xmlns="jabber:client"><body>before</body></message>`)
    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(0)

    emitStatus(XMPPConnectionState.Connected)
    expect(render(sent[0])).toBe(`<enable xmlns="${SM_NAMESPACE}" resume="true"/>`)

    emitIncoming(`<enabled xmlns="${SM_NAMESPACE}" id="abc" resume="true"/>`)
    await Promise.resolve()

    emitIncoming(`<message xmlns="jabber:client"><body>hi</body></message>`)
    emitIncoming(`<iq xmlns="jabber:client" type="result" id="1"/>`)
    emitIncoming(`<presence xmlns="jabber:client"/>`)
    emitIncoming(`<query xmlns="jabber:iq:roster"/>`)

    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(2)
    expect(render(sent[1])).toBe(`<a xmlns="${SM_NAMESPACE}" h="3"/>`)

    // Does not respond after disconnect
    emitStatus(XMPPConnectionState.Disconnected)
    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(2)
  })

  it("handles <failed> response without unhandled rejection", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const { connection, sent, emitIncoming, emitStatus } = createMockConnection([{ name: "sm", xmlns: SM_NAMESPACE, value: [] }])
    withStreamManagement(connection)

    emitStatus(XMPPConnectionState.Connected)
    emitIncoming(`<failed xmlns="${SM_NAMESPACE}"><unexpected-request xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></failed>`)
    await Promise.resolve()

    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(1)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it("tracks outbound unacked queue, sends proactive <r/> at threshold, and prunes on <a/>", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const onAck = vi.fn()
    const onEnabled = vi.fn()
    const onStateChange = vi.fn()
    const sm = new StreamManagementPlugin(conn, { requestAckThreshold: 2, onAck, onEnabled, onStateChange })

    await connectAndEnableSm(ws, conn)
    expect(onEnabled).toHaveBeenCalledTimes(1)
    expect(onStateChange).toHaveBeenCalled()
    ws.sent.length = 0

    conn.sendMessage({ to: "bob@example.com", type: "chat" }, createElement("body", {}, "msg 1"))
    expect(sm.unackedStanzas).toHaveLength(1)
    expect(ws.sent).toHaveLength(1)

    // 2nd stanza triggers automatic <r/>
    conn.sendMessage({ to: "bob@example.com", type: "chat" }, createElement("body", {}, "msg 2"))
    expect(sm.unackedStanzas).toHaveLength(2)
    expect(ws.sent).toHaveLength(3)
    expect(ws.sent[2]).toBe(`<r xmlns="${SM_NAMESPACE}"/>`)

    // Server acknowledges h=1 -> 1 stanza pruned, 1 remains unacked
    ws.receive(`<a xmlns="${SM_NAMESPACE}" h="1"/>`)
    expect(sm.unackedStanzas).toHaveLength(1)
    expect(onAck).toHaveBeenCalledTimes(1)
    expect(onAck.mock.calls[0][0]).toHaveLength(1)
    expect(onAck.mock.calls[0][1]).toBe(1)

    // Server acknowledges h=2 -> queue empty
    ws.receive(`<a xmlns="${SM_NAMESPACE}" h="2"/>`)
    expect(sm.unackedStanzas).toHaveLength(0)

    sm.dispose()
  })

  it("resumes stream on reconnect (skipping bind) and replays unacknowledged stanzas without double-counting", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const onResumed = vi.fn()
    const outgoingObserved: XmlElement[] = []
    conn.onOutgoingMessage({ tagName: "message" }, (el) => outgoingObserved.push(el))
    const sm = new StreamManagementPlugin(conn, { requestAckThreshold: 0, onResumed })

    await connectAndEnableSm(ws, conn, "resume-id-42")
    ws.sent.length = 0

    // Receive 2 inbound stanzas and send 3 outbound stanzas (only 1 acked before drop)
    ws.receive('<message xmlns="jabber:client" from="bob@example.com"><body>in-1</body></message>')
    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/mob"/>')
    conn.sendMessage({ to: "bob@example.com", type: "chat" }, createElement("body", {}, "out-1"))
    conn.sendMessage({ to: "bob@example.com", type: "chat" }, createElement("body", {}, "out-2"))
    conn.sendMessage({ to: "bob@example.com", type: "chat" }, createElement("body", {}, "out-3"))
    expect(outgoingObserved).toHaveLength(3)

    // Unexpected connection drop (not manual disconnect)
    ws.dropConnection()
    await flush()
    ws.sent.length = 0

    // Reconnect: should send <resume h="2" previd="resume-id-42"/> and skip <bind>
    const reconnectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret", resource: "web" },
    })
    await flush()
    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
    )
    await flush()
    ws.receive('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')
    await flush()
    ws.receive(
      `<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/><sm xmlns="${SM_NAMESPACE}"/></stream:features>`
    )
    await flush()

    expect(ws.sent.at(-1)).toBe(`<resume xmlns="${SM_NAMESPACE}" h="2" previd="resume-id-42"/>`)

    // Server confirms resumption with h="1" (out-1 received, out-2 & out-3 lost)
    ws.receive(`<resumed xmlns="${SM_NAMESPACE}" h="1" previd="resume-id-42"/>`)
    await reconnectPromise
    await flush()

    // Bind was skipped and JID preserved; out-2 & out-3 replayed; no <enable/> resent
    expect(conn.jid).toBe("alice@example.com/web")
    expect(ws.sent.some((s) => s.includes("<bind"))).toBe(false)
    expect(ws.sent.some((s) => s.includes("<enable"))).toBe(false)
    const replayed = ws.sent.filter((s) => s.includes("<body>out-"))
    expect(replayed).toHaveLength(2)
    expect(replayed[0]).toContain("out-2")
    expect(replayed[1]).toContain("out-3")

    // Replayed stanzas must NOT have been double-counted or re-emitted to outgoingMessage$
    expect(outgoingObserved).toHaveLength(3)
    expect(sm.outgoingCount).toBe(3)
    expect(sm.unackedStanzas).toHaveLength(2)
    expect(onResumed).toHaveBeenCalledWith({ previd: "resume-id-42", h: 1, replayedCount: 2 })

    sm.dispose()
  })

  it("falls back to bind and fresh <enable/> when <resume/> fails with <failed/>", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const sm = new StreamManagementPlugin(conn, { requestAckThreshold: 0 })

    await connectAndEnableSm(ws, conn, "expired-id")
    ws.dropConnection()
    await flush()
    ws.sent.length = 0

    const reconnectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret", resource: "web" },
    })
    await flush()
    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
    )
    await flush()
    ws.receive('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')
    await flush()
    ws.receive(
      `<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/><sm xmlns="${SM_NAMESPACE}"/></stream:features>`
    )
    await flush()

    expect(ws.sent.at(-1)).toBe(`<resume xmlns="${SM_NAMESPACE}" h="0" previd="expired-id"/>`)

    // Server rejects resumption
    ws.receive(`<failed xmlns="${SM_NAMESPACE}"><item-not-found xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></failed>`)
    await flush()

    // Should fall back to resource bind
    const bindIq = parseXml(ws.sent.at(-1) ?? "")
    expect(bindIq.tagName).toBe("iq")
    expect(bindIq.getElementsByTagName("bind").length).toBe(1)

    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${bindIq.getAttribute("id")}"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><jid>alice@example.com/web2</jid></bind></iq>`
    )
    await reconnectPromise
    await flush()

    expect(conn.jid).toBe("alice@example.com/web2")
    expect(ws.sent.at(-1)).toBe(`<enable xmlns="${SM_NAMESPACE}" resume="true"/>`)

    sm.dispose()
  })

  it("clears resumable state on explicit disconnect()", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const sm = new StreamManagementPlugin(conn)

    await connectAndEnableSm(ws, conn, "clean-close-id")
    expect(sm.context.id).toBe("clean-close-id")

    await conn.disconnect()
    expect(sm.context.id).toBeUndefined()
    expect(sm.context.enabled).toBe(false)
    expect(sm.context.resume).toBe(false)

    sm.dispose()
  })

  it("reconciles SASL 2 inline smResumed on Connected, replays unacked stanzas, and makes dispose() idempotent", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const onResumed = vi.fn()
    const onStateChange = vi.fn()
    const sm = new StreamManagementPlugin(conn, { requestAckThreshold: 10 })
    sm.onResumed(onResumed)
    sm.onStateChange(onStateChange)

    await connectAndEnableSm(ws, conn, "sasl2-sm-1")
    conn.sendMessage({ to: "bob@example.com", type: "chat", id: "m1" }, createElement("body", {}, "First"))
    conn.sendMessage({ to: "bob@example.com", type: "chat", id: "m2" }, createElement("body", {}, "Second"))
    expect(sm.unackedStanzas).toHaveLength(2)

    ws.dropConnection()
    await flush()

    // Reconnect using SASL 2 with inline <resumed/>
    const reconnectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret" },
      sasl2: { resumeSm: { h: sm.incomingCount, previd: "sasl2-sm-1" } },
    })
    await flush()
    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><authentication xmlns="urn:xmpp:sasl:2"><mechanism>PLAIN</mechanism><inline><sm xmlns="urn:xmpp:sm:3"/></inline></authentication></stream:features>'
    )
    await flush()
    const sentBeforeSuccess = ws.sent.length
    ws.receive(
      '<success xmlns="urn:xmpp:sasl:2"><authorization-identifier>alice@example.com/web</authorization-identifier><resumed xmlns="urn:xmpp:sm:3" h="1" previd="sasl2-sm-1"/></success>'
    )
    await reconnectPromise
    await flush()

    // Must NOT send <enable/>; must replay only m2 (h=1 acknowledged m1)
    const postSuccessSent = ws.sent.slice(sentBeforeSuccess)
    expect(postSuccessSent.some((xml) => xml.includes("<enable"))).toBe(false)
    expect(postSuccessSent.some((xml) => xml.includes('id="m2"'))).toBe(true)
    expect(postSuccessSent.some((xml) => xml.includes('id="m1"'))).toBe(false)
    expect(sm.context.enabled).toBe(true)
    expect(onResumed).toHaveBeenCalledWith({ previd: "sasl2-sm-1", h: 1, replayedCount: 1 })

    // BaseXMPPPlugin.dispose() must be idempotent: second call must not fire onStateChange again
    const changesBeforeDispose = onStateChange.mock.calls.length
    sm.dispose()
    sm.dispose()
    expect(onStateChange.mock.calls.length).toBe(changesBeforeDispose + 1)
  })
})
