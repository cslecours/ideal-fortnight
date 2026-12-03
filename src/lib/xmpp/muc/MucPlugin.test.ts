import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { createElement } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { MucPlugin } from "./MucPlugin"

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

describe("MucPlugin (XEP-0045)", () => {
  it("joins a room with password & history, tracks occupants/roles/affiliations, and leaves cleanly", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    conn.context = { domain: "example.com" }

    const muc = new MucPlugin(conn)
    const occupantEvents: Array<{ type: string; nick: string }> = []
    muc.onOccupantChange((ev) => occupantEvents.push({ type: ev.type, nick: ev.occupant.nick }))

    const joinPromise = muc.joinRoom("dev@conference.example.com", "alice", {
      password: "secret",
      history: { maxstanzas: 25 },
    })

    const sentJoin = parseXml(ws.sent[0])
    expect(sentJoin.tagName).toBe("presence")
    expect(sentJoin.getAttribute("to")).toBe("dev@conference.example.com/alice")
    expect(sentJoin.getElementsByTagName("password").item(0)?.textContent).toBe("secret")
    expect(sentJoin.getElementsByTagName("history").item(0)?.getAttribute("maxstanzas")).toBe("25")

    // Existing occupant presence arrives before self-presence
    ws.receive(
      `<presence xmlns="jabber:client" from="dev@conference.example.com/bob" to="alice@example.com/web">
        <show>chat</show>
        <x xmlns="http://jabber.org/protocol/muc#user">
          <item affiliation="owner" role="moderator" jid="bob@example.com/phone"/>
        </x>
      </presence>`
    )

    // Self-presence (status 110) resolves joinRoom
    ws.receive(
      `<presence xmlns="jabber:client" from="dev@conference.example.com/alice" to="alice@example.com/web">
        <x xmlns="http://jabber.org/protocol/muc#user">
          <item affiliation="member" role="participant" jid="alice@example.com/web"/>
          <status code="110"/>
        </x>
      </presence>`
    )

    const room = await joinPromise
    expect(room.joined).toBe(true)
    expect(room.nick).toBe("alice")
    expect(room.occupants.size).toBe(2)
    expect(room.occupants.get("bob")).toMatchObject({
      nick: "bob",
      affiliation: "owner",
      role: "moderator",
      realJid: "bob@example.com/phone",
      show: "chat",
      isSelf: false,
    })
    expect(room.occupants.get("alice")).toMatchObject({
      nick: "alice",
      affiliation: "member",
      role: "participant",
      isSelf: true,
    })
    expect(occupantEvents).toEqual([
      { type: "joined", nick: "bob" },
      { type: "joined", nick: "alice" },
    ])

    // Bob leaves
    ws.receive(
      `<presence xmlns="jabber:client" from="dev@conference.example.com/bob" type="unavailable">
        <x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="owner" role="none"/></x>
      </presence>`
    )
    expect(room.occupants.has("bob")).toBe(false)

    // Alice leaves
    muc.leaveRoom("dev@conference.example.com", "Signing off")
    const sentLeave = parseXml(ws.sent[1])
    expect(sentLeave.getAttribute("type")).toBe("unavailable")
    expect(sentLeave.getAttribute("to")).toBe("dev@conference.example.com/alice")
    expect(sentLeave.getElementsByTagName("status").item(0)?.textContent).toBe("Signing off")
    expect(muc.getRoom("dev@conference.example.com")).toBeUndefined()

    muc.dispose()
  })

  it("rejects joinRoom with StanzaError (e.g. nickname conflict) and cleans up room state", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const muc = new MucPlugin(conn)

    const joinPromise = muc.joinRoom("dev@conference.example.com", "taken")
    ws.receive(
      `<presence xmlns="jabber:client" from="dev@conference.example.com/taken" type="error">
        <error type="cancel"><conflict xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error>
      </presence>`
    )

    await expect(joinPromise).rejects.toBeInstanceOf(StanzaError)
    expect(muc.getRoom("dev@conference.example.com")).toBeUndefined()

    muc.dispose()
  })

  it("sends and receives groupchat messages, subject updates, private messages, and invites", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const muc = new MucPlugin(conn)

    const joinPromise = muc.joinRoom("dev@conference.example.com", "alice")
    ws.receive(
      '<presence xmlns="jabber:client" from="dev@conference.example.com/alice"><x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="member" role="participant"/><status code="110"/></x></presence>'
    )
    await joinPromise
    ws.sent.length = 0

    const onMessage = vi.fn()
    const onSubject = vi.fn()
    muc.onMessage(onMessage)
    muc.onSubjectChange(onSubject)

    muc.sendMessage("dev@conference.example.com", "Hello room!", [
      createElement("active", { xmlns: "http://jabber.org/protocol/chatstates" }),
    ])
    const sentMsg = parseXml(ws.sent[0])
    expect(sentMsg.getAttribute("type")).toBe("groupchat")
    expect(sentMsg.getAttribute("to")).toBe("dev@conference.example.com")
    expect(sentMsg.getElementsByTagName("body").item(0)?.textContent).toBe("Hello room!")
    expect(sentMsg.getElementsByTagName("active").length).toBe(1)

    muc.sendPrivateMessage("dev@conference.example.com", "bob", "Psst")
    expect(parseXml(ws.sent[1]).getAttribute("type")).toBe("chat")
    expect(parseXml(ws.sent[1]).getAttribute("to")).toBe("dev@conference.example.com/bob")

    muc.setSubject("dev@conference.example.com", "Release Day")
    expect(parseXml(ws.sent[2]).getElementsByTagName("subject").item(0)?.textContent).toBe("Release Day")

    muc.inviteUser("dev@conference.example.com", "carol@example.com", "Join us!")
    const inviteEl = parseXml(ws.sent[3])
    expect(inviteEl.getElementsByTagName("invite").item(0)?.getAttribute("to")).toBe("carol@example.com")
    expect(inviteEl.getElementsByTagName("reason").item(0)?.textContent).toBe("Join us!")

    // Incoming subject change updates room state
    ws.receive(
      '<message xmlns="jabber:client" from="dev@conference.example.com/bob" type="groupchat"><subject>Sprint 42</subject></message>'
    )
    expect(muc.getRoom("dev@conference.example.com")?.subject).toBe("Sprint 42")
    expect(onSubject).toHaveBeenCalledWith("dev@conference.example.com", "Sprint 42", "bob")

    // Incoming delayed groupchat message
    ws.receive(
      '<message xmlns="jabber:client" from="dev@conference.example.com/bob" id="m1" type="groupchat"><body>Hi all</body><delay xmlns="urn:xmpp:delay" stamp="2026-06-01T10:00:00.000Z"/></message>'
    )
    expect(onMessage).toHaveBeenCalledTimes(2)
    expect(onMessage.mock.calls[1][0]).toMatchObject({
      roomJid: "dev@conference.example.com",
      nick: "bob",
      id: "m1",
      body: "Hi all",
    })
    expect(onMessage.mock.calls[1][0].delay?.stamp.toISOString()).toBe("2026-06-01T10:00:00.000Z")

    muc.dispose()
  })

  it("configures rooms via XEP-0004 Data Forms and supports moderation (setRole / setAffiliation / destroyRoom)", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const muc = new MucPlugin(conn, { mucDomain: "conference.example.com" })

    const configPromise = muc.configureRoom("dev@conference.example.com", {
      "muc#roomconfig_roomname": "Dev Room",
      "muc#roomconfig_persistentroom": true,
    })
    const configReq = parseXml(ws.sent[0])
    expect(ws.sent[0]).toContain('<field var="FORM_TYPE" type="hidden"><value>http://jabber.org/protocol/muc#roomconfig</value></field>')
    expect(ws.sent[0]).toContain('<field var="muc#roomconfig_roomname"><value>Dev Room</value></field>')
    expect(ws.sent[0]).toContain('<field var="muc#roomconfig_persistentroom"><value>1</value></field>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${configReq.getAttribute("id")}"/>`)
    await configPromise

    const kickPromise = muc.setRole("dev@conference.example.com", "troll", "none", "Spamming")
    const kickReq = parseXml(ws.sent[1])
    expect(kickReq.getElementsByTagName("item").item(0)?.getAttribute("nick")).toBe("troll")
    expect(kickReq.getElementsByTagName("item").item(0)?.getAttribute("role")).toBe("none")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${kickReq.getAttribute("id")}"/>`)
    await kickPromise

    const banPromise = muc.setAffiliation("dev@conference.example.com", "troll@evil.example", "outcast", "Banned")
    const banReq = parseXml(ws.sent[2])
    expect(banReq.getElementsByTagName("item").item(0)?.getAttribute("affiliation")).toBe("outcast")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${banReq.getAttribute("id")}"/>`)
    await banPromise

    const destroyPromise = muc.destroyRoom("dev@conference.example.com", "Moved", "new@conference.example.com")
    const destroyReq = parseXml(ws.sent[3])
    expect(destroyReq.getElementsByTagName("destroy").item(0)?.getAttribute("jid")).toBe("new@conference.example.com")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${destroyReq.getAttribute("id")}"/>`)
    await destroyPromise

    muc.dispose()
  })
})
