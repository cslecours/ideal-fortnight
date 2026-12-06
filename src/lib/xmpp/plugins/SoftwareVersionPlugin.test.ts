import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { buildSoftwareVersionElement, parseSoftwareVersion, SoftwareVersionPlugin } from "./SoftwareVersionPlugin"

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

async function flush(count = 5) {
  for (let i = 0; i < count; i++) {
    await Promise.resolve()
  }
}

describe("SoftwareVersionPlugin (XEP-0092)", () => {
  it("builds and parses software version elements with optional <os/>", () => {
    const xml = render(buildSoftwareVersionElement({ name: "Ideal Fortnight", version: "1.0.0", os: "Web" }))
    expect(xml).toBe('<query xmlns="jabber:iq:version"><name>Ideal Fortnight</name><version>1.0.0</version><os>Web</os></query>')
    expect(parseSoftwareVersion(parseXml(xml))).toEqual({ name: "Ideal Fortnight", version: "1.0.0", os: "Web" })

    const noOsXml = render(buildSoftwareVersionElement({ name: "ejabberd", version: "25.03" }))
    expect(parseSoftwareVersion(parseXml(noOsXml))).toEqual({ name: "ejabberd", version: "25.03" })
  })

  it("responds to inbound version queries, advertises Disco feature, and cleans up on dispose()", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const sv = new SoftwareVersionPlugin(conn, { disco, name: "MyClient", version: "2.3.4", os: "Browser" })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(Namespaces.VERSION)

    ws.receive(
      '<iq xmlns="jabber:client" type="get" id="ver-1" from="bob@example.com/phone" to="alice@example.com/web"><query xmlns="jabber:iq:version"/></iq>'
    )
    await flush()

    const reply = parseXml(ws.sent[0])
    expect(reply.getAttribute("type")).toBe("result")
    expect(reply.getAttribute("id")).toBe("ver-1")
    expect(parseSoftwareVersion(reply)).toEqual({ name: "MyClient", version: "2.3.4", os: "Browser" })

    sv.dispose()
    await disco.ready
    expect(disco.getOwnCapabilities().features).not.toContain(Namespaces.VERSION)
    disco.dispose()
  })

  it("queries a remote entity's version and rejects on IQ errors", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const sv = new SoftwareVersionPlugin(conn, { enableResponder: false })

    const queryPromise = sv.queryVersion("example.com")
    const req = parseXml(ws.sent[0])
    expect(req.getAttribute("to")).toBe("example.com")
    expect(ws.sent[0]).toContain('<query xmlns="jabber:iq:version"/>')

    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${req.getAttribute("id")}" from="example.com"><query xmlns="jabber:iq:version"><name>ejabberd</name><version>25.03</version></query></iq>`
    )
    expect(await queryPromise).toEqual({ name: "ejabberd", version: "25.03" })

    const errPromise = sv.queryVersion("silent.example.com")
    const errReq = parseXml(ws.sent[1])
    ws.receive(
      `<iq xmlns="jabber:client" type="error" id="${errReq.getAttribute("id")}"><error type="cancel"><service-unavailable xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>`
    )
    await expect(errPromise).rejects.toBeInstanceOf(StanzaError)

    sv.dispose()
  })
})
