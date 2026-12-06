import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { Roster } from "./RosterPlugin"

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

describe("Roster (RFC 6121 §2 & §3)", () => {
  it("fetches roster with groups, ask, approved, and Roster Versioning (ver)", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    conn.context = {
      domain: "example.com",
      features: [{ name: "ver", xmlns: Namespaces.ROSTER_VER, value: [], element: parseXml(`<ver xmlns="${Namespaces.ROSTER_VER}"/>`) }],
    }

    const roster = new Roster(conn)
    expect(roster.supportsVersioning()).toBe(true)

    const promise = roster.getRoster()
    const req = parseXml(ws.sent[0])
    const iqId = req.getAttribute("id")
    const queryEl = req.getElementsByTagName("query").item(0)
    expect(queryEl?.getAttribute("ver")).toBe("")

    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${iqId}">
        <query xmlns="jabber:iq:roster" ver="ver-1">
          <item jid="bob@example.com" name="Bob" subscription="both" approved="true"><group>Friends</group><group>Dev</group></item>
          <item jid="carol@example.com" subscription="none" ask="subscribe"/>
        </query>
      </iq>`
    )

    const items = await promise
    expect(roster.version).toBe("ver-1")
    expect(items).toEqual([
      { jid: "bob@example.com", name: "Bob", subscription: "both", approved: true, groups: ["Friends", "Dev"] },
      { jid: "carol@example.com", subscription: "none", ask: "subscribe", groups: [] },
    ])
  })

  it("preserves cached roster when server returns empty <iq type='result'/> for matching ver", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.context = {
      domain: "example.com",
      features: [{ name: "ver", xmlns: Namespaces.ROSTER_VER, value: [], element: parseXml(`<ver xmlns="${Namespaces.ROSTER_VER}"/>`) }],
    }

    const roster = new Roster(conn, {
      version: "ver-9",
      items: [{ jid: "bob@example.com", name: "Bob", subscription: "both", groups: ["Friends"] }],
    })

    const promise = roster.getRoster()
    const req = parseXml(ws.sent[0])
    expect(req.getElementsByTagName("query").item(0)?.getAttribute("ver")).toBe("ver-9")

    // Empty IQ result = cached roster is current (RFC 6121 §2.6.3)
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${req.getAttribute("id")}"/>`)
    const items = await promise
    expect(items).toEqual([{ jid: "bob@example.com", name: "Bob", subscription: "both", groups: ["Friends"] }])
  })

  it("sends roster set with groups, removeContact, and subscription presence stanzas", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const roster = new Roster(conn)

    const addPromise = roster.addContact("bob@example.com", "Bob", ["Friends", "Work"])
    const addReq = parseXml(ws.sent[0])
    const groups = Array.from(addReq.getElementsByTagName("group")).map((g) => g.textContent)
    expect(groups).toEqual(["Friends", "Work"])
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${addReq.getAttribute("id")}"/>`)
    await addPromise

    const rmPromise = roster.removeContact("bob@example.com")
    const rmReq = parseXml(ws.sent[1])
    expect(rmReq.getElementsByTagName("item").item(0)?.getAttribute("subscription")).toBe("remove")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${rmReq.getAttribute("id")}"/>`)
    await rmPromise

    roster.requestSubscription("carol@example.com", "Hi!")
    expect(ws.sent[2]).toContain('type="subscribe"')
    expect(ws.sent[2]).toContain("<status>Hi!</status>")

    roster.cancelSubscription("carol@example.com")
    expect(ws.sent[3]).toContain('type="unsubscribe"')
  })

  it("detects RFC 6121 §3.4 subscription pre-approval feature and sends pre-approval presence to bare JID", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const roster = new Roster(conn)
    expect(roster.supportsPreApproval()).toBe(false)

    conn.context = {
      domain: "example.com",
      features: [
        { name: "sub", xmlns: Namespaces.PRE_APPROVAL, value: [], element: parseXml(`<sub xmlns="${Namespaces.PRE_APPROVAL}"/>`) },
      ],
    }
    expect(roster.supportsPreApproval()).toBe(true)

    roster.preApproveSubscription("dave@example.com/phone")
    const sent = parseXml(ws.sent[0])
    expect(sent.tagName).toBe("presence")
    expect(sent.getAttribute("to")).toBe("dave@example.com")
    expect(sent.getAttribute("type")).toBe("subscribed")
    roster.dispose()
  })

  it("detects RFC 6121 §3.4 subscription pre-approval feature and sends pre-approval presence to bare JID", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const roster = new Roster(conn)
    expect(roster.supportsPreApproval()).toBe(false)

    conn.context = {
      domain: "example.com",
      features: [{ name: "sub", xmlns: Namespaces.PRE_APPROVAL, value: [], element: parseXml(`<sub xmlns="${Namespaces.PRE_APPROVAL}"/>`) }],
    }
    expect(roster.supportsPreApproval()).toBe(true)

    roster.preApproveSubscription("dave@example.com/phone")
    const sent = parseXml(ws.sent[0])
    expect(sent.tagName).toBe("presence")
    expect(sent.getAttribute("to")).toBe("dave@example.com")
    expect(sent.getAttribute("type")).toBe("subscribed")
    roster.dispose()
  })

  it("handles authorized roster pushes (including removal + ver update) and rejects spoofed pushes", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    conn.context = { domain: "example.com" }

    const roster = new Roster(conn)
    const onPush = vi.fn()
    roster.onRosterPush(onPush)

    // Spoofed push from external JID -> forbidden error
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="spoof-1" from="mallory@evil.example"><query xmlns="jabber:iq:roster"><item jid="x@y" subscription="both"/></query></iq>'
    )
    await flush()
    expect(onPush).not.toHaveBeenCalled()
    const spoofReply = parseXml(ws.sent[0])
    expect(spoofReply.getAttribute("type")).toBe("error")
    expect(spoofReply.getElementsByTagName("forbidden").length).toBe(1)

    // Authorized push (omitted from) adds Bob with group and updates version
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-1"><query xmlns="jabber:iq:roster" ver="ver-2"><item jid="bob@example.com" name="Bob" subscription="to"><group>Team</group></item></query></iq>'
    )
    await flush()
    expect(onPush).toHaveBeenCalledTimes(1)
    expect(roster.version).toBe("ver-2")
    expect(roster.state).toEqual([{ jid: "bob@example.com", name: "Bob", subscription: "to", groups: ["Team"] }])
    expect(parseXml(ws.sent[1]).getAttribute("type")).toBe("result")

    // Push with subscription="remove" removes Bob
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-2" from="alice@example.com"><query xmlns="jabber:iq:roster" ver="ver-3"><item jid="bob@example.com" subscription="remove"/></query></iq>'
    )
    await flush()
    expect(roster.version).toBe("ver-3")
    expect(roster.state).toEqual([])
  })

  it("notifies multiple onRosterPush listeners, updates state without listeners, and cleans up on dispose()", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    conn.context = { domain: "example.com" }

    const roster = new Roster(conn)

    // Push with no listeners still updates roster state and replies result
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-no-listener"><query xmlns="jabber:iq:roster" ver="v1"><item jid="bob@example.com" subscription="to"/></query></iq>'
    )
    await flush()
    expect(roster.state).toEqual([{ jid: "bob@example.com", subscription: "to", groups: [] }])
    expect(parseXml(ws.sent[0]).getAttribute("type")).toBe("result")

    // Multiple listeners both receive the push
    const listenerA = vi.fn()
    const listenerB = vi.fn()
    const offA = roster.onRosterPush(listenerA)
    roster.onRosterPush(listenerB)

    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-multi"><query xmlns="jabber:iq:roster" ver="v2"><item jid="carol@example.com" subscription="both"/></query></iq>'
    )
    await flush()
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerB).toHaveBeenCalledTimes(1)

    // Unsubscribing listenerA keeps listenerB active
    offA()
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-after-off"><query xmlns="jabber:iq:roster" ver="v3"><item jid="carol@example.com" subscription="remove"/></query></iq>'
    )
    await flush()
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerB).toHaveBeenCalledTimes(2)

    // Disposing unregisters the IQ handler so subsequent pushes return service-unavailable
    roster.dispose()
    ws.receive(
      '<iq xmlns="jabber:client" type="set" id="push-after-dispose"><query xmlns="jabber:iq:roster"><item jid="dave@example.com" subscription="to"/></query></iq>'
    )
    await flush()
    expect(listenerB).toHaveBeenCalledTimes(2)
    const afterDisposeReply = parseXml(ws.sent[ws.sent.length - 1])
    expect(afterDisposeReply.getAttribute("type")).toBe("error")
    expect(afterDisposeReply.getElementsByTagName("service-unavailable").length).toBe(1)
  })
})
