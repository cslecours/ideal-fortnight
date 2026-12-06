import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { featureDetection } from "../stream/featureDetection"
import { XMPPConnection } from "../XMPPConnection"
import { ClientStatePlugin, csiActiveElement, csiInactiveElement, type VisibilityDocument } from "./ClientStatePlugin"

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

function createFakeDocument(initialState = "visible") {
  const listeners = new Set<() => void>()
  let state = initialState
  const doc: VisibilityDocument & { setVisibility(next: string): void; listenerCount(): number } = {
    get visibilityState() {
      return state
    },
    addEventListener(_type, listener) {
      listeners.add(listener)
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener)
    },
    setVisibility(next: string) {
      state = next
      for (const listener of listeners) {
        listener()
      }
    },
    listenerCount() {
      return listeners.size
    },
  }
  return doc
}

describe("ClientStatePlugin (XEP-0352)", () => {
  it("builds <active/> and <inactive/> elements in urn:xmpp:csi:0", () => {
    expect(render(csiActiveElement())).toBe('<active xmlns="urn:xmpp:csi:0"/>')
    expect(render(csiInactiveElement())).toBe('<inactive xmlns="urn:xmpp:csi:0"/>')
  })

  it("checks stream features and only sends CSI indicators when supported", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const csi = new ClientStatePlugin(conn)

    // Without CSI feature advertised
    conn.context.features = featureDetection(
      parseXml(
        '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/></stream:features>'
      )
    )
    expect(csi.isSupported()).toBe(false)
    expect(csi.setInactive()).toBe(false)
    expect(ws.sent).toHaveLength(0)

    // With CSI feature advertised
    conn.context.features = featureDetection(
      parseXml('<stream:features xmlns:stream="http://etherx.jabber.org/streams"><csi xmlns="urn:xmpp:csi:0"/></stream:features>')
    )
    expect(csi.isSupported()).toBe(true)
    expect(csi.setInactive()).toBe(true)
    expect(csi.state).toBe("inactive")
    expect(ws.sent[0]).toBe('<inactive xmlns="urn:xmpp:csi:0"/>')

    expect(csi.setActive()).toBe(true)
    expect(csi.state).toBe("active")
    expect(ws.sent[1]).toBe('<active xmlns="urn:xmpp:csi:0"/>')

    csi.dispose()
  })

  it("binds document visibilitychange events and cleans up on unbind/dispose", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.context.features = featureDetection(
      parseXml('<stream:features xmlns:stream="http://etherx.jabber.org/streams"><csi xmlns="urn:xmpp:csi:0"/></stream:features>')
    )
    const csi = new ClientStatePlugin(conn)
    const fakeDoc = createFakeDocument("visible")

    const unbind = csi.bindDocumentVisibility(fakeDoc)
    expect(fakeDoc.listenerCount()).toBe(1)

    fakeDoc.setVisibility("hidden")
    expect(csi.state).toBe("inactive")
    expect(ws.sent[0]).toBe('<inactive xmlns="urn:xmpp:csi:0"/>')

    fakeDoc.setVisibility("visible")
    expect(csi.state).toBe("active")
    expect(ws.sent[1]).toBe('<active xmlns="urn:xmpp:csi:0"/>')

    unbind()
    expect(fakeDoc.listenerCount()).toBe(0)

    fakeDoc.setVisibility("hidden")
    expect(ws.sent).toHaveLength(2)

    csi.dispose()
  })

  it("respects SASL 2 inline csiInactive state and Bind 2 inline CSI support", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const csi = new ClientStatePlugin(conn)

    const connectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret" },
      sasl2: { bind2: { initialCsiState: "inactive" } },
    })

    for (let i = 0; i < 6; i++) await Promise.resolve()
    ws.receive(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><authentication xmlns="urn:xmpp:sasl:2"><mechanism>PLAIN</mechanism><inline><bind xmlns="urn:xmpp:bind:0"><inline><feature var="urn:xmpp:csi:0"/></inline></bind></inline></authentication></stream:features>'
    )
    for (let i = 0; i < 6; i++) await Promise.resolve()
    ws.receive(
      '<success xmlns="urn:xmpp:sasl:2"><authorization-identifier>alice@example.com/web</authorization-identifier><bound xmlns="urn:xmpp:bind:0"/></success>'
    )
    await connectPromise

    expect(csi.isSupported()).toBe(true)
    expect(csi.state).toBe("inactive")

    csi.dispose()
  })
})
