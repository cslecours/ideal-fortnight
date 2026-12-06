import { BehaviorSubject, Subject } from "rxjs"
import { beforeEach, describe, expect, it } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { createElement } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { toVerHash } from "./caps/capabilities"
import { capabilitiesCache } from "./caps/capabilitiesCache"
import { DiscoPlugin } from "./discoPlugin"
import { fromDiscoResult } from "./discoResult"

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

async function flush(count = 6) {
  for (let i = 0; i < count; i++) {
    await Promise.resolve()
  }
}

describe("DiscoPlugin (XEP-0030 & XEP-0115)", () => {
  beforeEach(() => {
    capabilitiesCache.clear()
  })

  it("responds to inbound disco#info queries (bare and matching caps node#ver) and rejects unknown nodes", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"

    const disco = new DiscoPlugin(conn, {
      node: "https://example.org/client",
      identities: [{ category: "client", type: "pc", name: "Exodus 0.9.1" }],
      features: [Namespaces.MUC],
    })
    const expectedVer = await disco.ready
    expect(expectedVer).toBe("QgayPKawpkPSDYmwT/WM94uAlu0=")

    // Bare disco#info query
    ws.receive(
      '<iq xmlns="jabber:client" type="get" id="d1" from="bob@example.com/res"><query xmlns="http://jabber.org/protocol/disco#info"/></iq>'
    )
    await flush()

    const reply1 = parseXml(ws.sent[0])
    expect(reply1.getAttribute("type")).toBe("result")
    expect(reply1.getAttribute("id")).toBe("d1")
    expect(reply1.getAttribute("to")).toBe("bob@example.com/res")
    const parsedCaps = fromDiscoResult(reply1)
    expect(await toVerHash(parsedCaps)).toBe(expectedVer)

    // Matching caps node#ver query
    ws.receive(
      `<iq xmlns="jabber:client" type="get" id="d2" from="bob@example.com/res"><query xmlns="http://jabber.org/protocol/disco#info" node="https://example.org/client#${expectedVer}"/></iq>`
    )
    await flush()
    const reply2 = parseXml(ws.sent[1])
    expect(reply2.getAttribute("type")).toBe("result")
    expect(reply2.getElementsByTagName("query").item(0)?.getAttribute("node")).toBe(`https://example.org/client#${expectedVer}`)

    // Unknown node -> item-not-found
    ws.receive(
      '<iq xmlns="jabber:client" type="get" id="d3" from="bob@example.com/res"><query xmlns="http://jabber.org/protocol/disco#info" node="https://example.org/client#wrong"/></iq>'
    )
    await flush()
    const reply3 = parseXml(ws.sent[2])
    expect(reply3.getAttribute("type")).toBe("error")
    expect(reply3.getElementsByTagName("item-not-found").length).toBe(1)

    disco.dispose()
  })

  it("attaches XEP-0115 <c/> to outgoing available presence only, and updates ver when features change", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, {
      node: "https://example.org/client",
      identities: [{ category: "client", type: "web", name: "Test" }],
    })
    const ver1 = await disco.ready

    conn.sendPresence({}, createElement("show", {}, "chat"))
    const p1 = parseXml(ws.sent[0])
    const c1 = p1.getElementsByTagName("c").item(0)
    expect(c1?.getAttribute("xmlns")).toBe(Namespaces.CAPS)
    expect(c1?.getAttribute("hash")).toBe("sha-1")
    expect(c1?.getAttribute("node")).toBe("https://example.org/client")
    expect(c1?.getAttribute("ver")).toBe(ver1)

    // Non-available presence must NOT include <c/>
    conn.sendPresence({ type: "unavailable" })
    const p2 = parseXml(ws.sent[1])
    expect(p2.getElementsByTagName("c").length).toBe(0)

    // Adding a feature updates the cached ver hash
    const ver2 = await disco.addFeature(Namespaces.CHATSTATES)
    expect(ver2).not.toBe(ver1)
    conn.sendPresence()
    const p3 = parseXml(ws.sent[2])
    expect(p3.getElementsByTagName("c").item(0)?.getAttribute("ver")).toBe(ver2)

    // After dispose, <c/> is no longer attached
    disco.dispose()
    conn.sendPresence()
    expect(parseXml(ws.sent[3]).getElementsByTagName("c").length).toBe(0)
  })

  it("ref-counts features via registerFeature() with idempotent disposers", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { enableResponder: false, attachCapsToPresence: false })
    await disco.ready

    const releaseA = disco.registerFeature("urn:example:shared")
    const releaseB = disco.registerFeature("urn:example:shared")
    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain("urn:example:shared")

    // Releasing A (even twice) keeps the feature because B still holds a reference
    releaseA()
    releaseA()
    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain("urn:example:shared")

    // Releasing B drops the feature once refcount reaches 0
    releaseB()
    await disco.ready
    expect(disco.getOwnCapabilities().features).not.toContain("urn:example:shared")
    disco.dispose()
  })

  it("tracks peer <c/> from presence, verifies hash before caching, and refuses to cache spoofed caps", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { enableResponder: false, attachCapsToPresence: false })
    await disco.ready

    const validVer = "QgayPKawpkPSDYmwT/WM94uAlu0="
    ws.receive(
      `<presence xmlns="jabber:client" from="romeo@montague.lit/orchard"><c xmlns="http://jabber.org/protocol/caps" hash="sha-1" node="http://code.google.com/p/exodus" ver="${validVer}"/></presence>`
    )
    expect(disco.getPeerCapsInfo("romeo@montague.lit/orchard")).toEqual({
      hash: "sha-1",
      node: "http://code.google.com/p/exodus",
      ver: validVer,
    })

    // Query peer caps -> valid hash gets cached
    const capsPromise = disco.getPeerCapabilities("romeo@montague.lit/orchard")
    await flush()
    const sentIq = parseXml(ws.sent[0])
    const iqId = sentIq.getAttribute("id")

    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${iqId}" from="romeo@montague.lit/orchard">
        <query xmlns="http://jabber.org/protocol/disco#info" node="http://code.google.com/p/exodus#${validVer}">
          <identity category="client" type="pc" name="Exodus 0.9.1"/>
          <feature var="http://jabber.org/protocol/caps"/>
          <feature var="http://jabber.org/protocol/disco#info"/>
          <feature var="http://jabber.org/protocol/disco#items"/>
          <feature var="http://jabber.org/protocol/muc"/>
        </query>
      </iq>`
    )
    const caps = await capsPromise
    expect(caps?.features).toContain(Namespaces.MUC)
    expect(capabilitiesCache.has(validVer)).toBe(true)

    // Second lookup uses cache without sending another IQ
    expect(await disco.hasFeature("romeo@montague.lit/orchard", Namespaces.MUC)).toBe(true)
    expect(ws.sent).toHaveLength(1)

    // Spoofed ver hash must NOT be cached
    const badPromise = disco.sendDiscoInfoQuery("mallory@evil.lit/x", "http://evil.lit#fakeHashValue=")
    await flush()
    const badId = parseXml(ws.sent[1]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${badId}" from="mallory@evil.lit/x">
        <query xmlns="http://jabber.org/protocol/disco#info" node="http://evil.lit#fakeHashValue=">
          <identity category="client" type="pc" name="Spoofed"/>
          <feature var="http://jabber.org/protocol/muc"/>
        </query>
      </iq>`
    )
    await badPromise
    expect(capabilitiesCache.has("fakeHashValue=")).toBe(false)

    // Unavailable presence clears peer caps
    ws.receive('<presence xmlns="jabber:client" from="romeo@montague.lit/orchard" type="unavailable"/>')
    expect(disco.getPeerCapsInfo("romeo@montague.lit/orchard")).toBeUndefined()

    disco.dispose()
  })
})
