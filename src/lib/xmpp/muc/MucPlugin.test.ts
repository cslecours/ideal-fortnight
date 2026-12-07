import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket"
import type { Websocket } from "../../websocket/websocket"
import { createElement } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { directMucInviteElement, MucPlugin, parseDirectMucInvite } from "./MucPlugin"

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

  it("tracks XEP-0421 occupant IDs on presence and groupchat messages and supports findOccupantById", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const muc = new MucPlugin(conn)

    const onMessage = vi.fn()
    muc.onMessage(onMessage)

    const joinPromise = muc.joinRoom("anon@conference.example.com", "alice")
    ws.receive(
      `<presence xmlns="jabber:client" from="anon@conference.example.com/bob">
        <x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="none" role="participant"/></x>
        <occupant-id xmlns="urn:xmpp:occupant-id:0" id="bob-stable-id"/>
      </presence>`
    )
    ws.receive(
      `<presence xmlns="jabber:client" from="anon@conference.example.com/alice">
        <x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="member" role="participant"/><status code="110"/></x>
        <occupant-id xmlns="urn:xmpp:occupant-id:0" id="alice-stable-id"/>
      </presence>`
    )
    const room = await joinPromise
    expect(room.supportsOccupantId).toBe(true)
    expect(room.occupants.get("bob")?.occupantId).toBe("bob-stable-id")
    expect(muc.findOccupantById("anon@conference.example.com", "bob-stable-id")?.nick).toBe("bob")

    ws.receive(
      `<message xmlns="jabber:client" from="anon@conference.example.com/bob" id="m1" type="groupchat">
        <body>Anonymous hello</body>
        <occupant-id xmlns="urn:xmpp:occupant-id:0" id="bob-stable-id"/>
      </message>`
    )
    expect(onMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        roomJid: "anon@conference.example.com",
        nick: "bob",
        occupantId: "bob-stable-id",
        body: "Anonymous hello",
      })
    )

    muc.dispose()
  })

  it("supports XEP-0425 moderated message retraction and rejects spoofed participant broadcasts", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "mod@example.com/web"
    const muc = new MucPlugin(conn)

    const onModerated = vi.fn()
    muc.onMessageModerated(onModerated)

    // Moderator sends IQ set to room
    const modPromise = muc.moderateMessage("dev@conference.example.com", "stanza-42", "Spam link")
    const req = parseXml(ws.sent[0])
    expect(req.tagName).toBe("iq")
    expect(req.getAttribute("type")).toBe("set")
    expect(req.getAttribute("to")).toBe("dev@conference.example.com")
    expect(ws.sent[0]).toContain('<moderate xmlns="urn:xmpp:message-moderate:1" id="stanza-42">')
    expect(ws.sent[0]).toContain('<retract xmlns="urn:xmpp:message-retract:1"/>')
    expect(ws.sent[0]).toContain("<reason>Spam link</reason>")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${req.getAttribute("id")}"/>`)
    await modPromise

    // Spoofed moderation broadcast from a participant occupant JID MUST be ignored
    ws.receive(
      `<message xmlns="jabber:client" type="groupchat" from="dev@conference.example.com/troll">
        <retract xmlns="urn:xmpp:message-retract:1" id="stanza-42">
          <moderated xmlns="urn:xmpp:message-moderate:1" by="dev@conference.example.com/mod"/>
        </retract>
      </message>`
    )
    expect(onModerated).not.toHaveBeenCalled()

    // Legitimate broadcast from bare room JID emits event
    ws.receive(
      `<message xmlns="jabber:client" type="groupchat" from="dev@conference.example.com">
        <retract xmlns="urn:xmpp:message-retract:1" id="stanza-42">
          <moderated xmlns="urn:xmpp:message-moderate:1" by="dev@conference.example.com/mod">
            <occupant-id xmlns="urn:xmpp:occupant-id:0" id="mod-id"/>
          </moderated>
          <reason>Spam link</reason>
        </retract>
      </message>`
    )
    expect(onModerated).toHaveBeenCalledTimes(1)
    expect(onModerated.mock.calls[0][0]).toMatchObject({
      roomJid: "dev@conference.example.com",
      messageId: "stanza-42",
      moderated: { by: "dev@conference.example.com/mod", occupantId: "mod-id" },
      reason: "Spam link",
      isTombstone: false,
    })

    muc.dispose()
  })

  it("supports XEP-0249 Direct MUC Invitations (build, parse, send, receive, and Disco feature)", async () => {
    expect(
      render(
        directMucInviteElement("dev@conference.example.com", {
          password: "secret",
          reason: "Join us!",
          continue: true,
          thread: "t-1",
        })
      )
    ).toBe(
      '<x xmlns="jabber:x:conference" jid="dev@conference.example.com" password="secret" reason="Join us!" continue="true" thread="t-1"/>'
    )

    const parsed = parseDirectMucInvite(
      parseXml(
        '<message xmlns="jabber:client" from="bob@example.com/phone"><x xmlns="jabber:x:conference" jid="dev@conference.example.com" password="p4ss" reason="Come in" continue="true" thread="t-1"/></message>'
      )
    )
    expect(parsed).toMatchObject({
      from: "bob@example.com/phone",
      roomJid: "dev@conference.example.com",
      password: "p4ss",
      reason: "Come in",
      continue: true,
      thread: "t-1",
    })

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const muc = new MucPlugin(conn, { disco })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(Namespaces.CONFERENCE)

    const onInvite = vi.fn()
    muc.onDirectInvite(onInvite)

    muc.sendDirectInvite("dev@conference.example.com", "carol@example.com", {
      password: "secret",
      reason: "Welcome",
    })
    expect(ws.sent[0]).toContain('to="carol@example.com"')
    expect(ws.sent[0]).toContain('xmlns="jabber:x:conference"')
    expect(ws.sent[0]).toContain('jid="dev@conference.example.com"')

    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone"><x xmlns="jabber:x:conference" jid="ops@conference.example.com" reason="Incident"/></message>'
    )
    expect(onInvite).toHaveBeenCalledTimes(1)
    expect(onInvite.mock.calls[0][0]).toMatchObject({
      from: "bob@example.com/phone",
      roomJid: "ops@conference.example.com",
      reason: "Incident",
    })

    muc.dispose()
    disco.dispose()
  })

  it("supports XEP-0410 MUC Self-Ping status classification and automatic rejoin", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    let clock = 1_000
    const muc = new MucPlugin(conn, { now: () => clock })

    const joinPromise = muc.joinRoom("dev@conference.example.com", "alice")
    ws.receive(
      '<presence xmlns="jabber:client" from="dev@conference.example.com/alice"><x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="member" role="participant"/><status code="110"/></x></presence>'
    )
    await joinPromise
    ws.sent.length = 0

    // 1. Normal IQ result -> joined
    const ping1 = muc.selfPing("dev@conference.example.com")
    const req1 = parseXml(ws.sent[0])
    expect(req1.getAttribute("to")).toBe("dev@conference.example.com/alice")
    expect(ws.sent[0]).toContain('<ping xmlns="urn:xmpp:ping"/>')
    clock = 1_045
    ws.receive(`<iq xmlns="jabber:client" type="result" from="dev@conference.example.com/alice" id="${req1.getAttribute("id")}"/>`)
    expect(await ping1).toEqual({
      roomJid: "dev@conference.example.com",
      nick: "alice",
      status: "joined",
      rttMs: 45,
    })

    // 2. service-unavailable still proves joined (XEP-0410 §4.1)
    const ping2 = muc.selfPing("dev@conference.example.com")
    const req2 = parseXml(ws.sent[1])
    ws.receive(
      `<iq xmlns="jabber:client" type="error" from="dev@conference.example.com/alice" id="${req2.getAttribute("id")}"><error type="cancel"><service-unavailable xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>`
    )
    expect((await ping2).status).toBe("joined")

    // 3. remote-server-timeout -> unreachable (room stays tracked as joined)
    const ping3 = muc.selfPing("dev@conference.example.com")
    const req3 = parseXml(ws.sent[2])
    ws.receive(
      `<iq xmlns="jabber:client" type="error" from="dev@conference.example.com/alice" id="${req3.getAttribute("id")}"><error type="wait"><remote-server-timeout xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>`
    )
    expect((await ping3).status).toBe("unreachable")
    expect(muc.getRoom("dev@conference.example.com")?.joined).toBe(true)

    // 4. not-acceptable with autoRejoin -> marks not-joined and rejoins automatically
    const ping4 = muc.selfPing("dev@conference.example.com", { autoRejoin: true })
    const req4 = parseXml(ws.sent[3])
    ws.receive(
      `<iq xmlns="jabber:client" type="error" from="dev@conference.example.com/alice" id="${req4.getAttribute("id")}"><error type="cancel"><not-acceptable xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>`
    )

    // Wait for joinRoom presence to be sent after the async IQ error rejection settles
    await vi.waitFor(() => {
      expect(ws.sent.length).toBeGreaterThanOrEqual(5)
    })
    const rejoinPresence = parseXml(ws.sent[4])
    expect(rejoinPresence.tagName).toBe("presence")
    expect(rejoinPresence.getAttribute("to")).toBe("dev@conference.example.com/alice")
    ws.receive(
      '<presence xmlns="jabber:client" from="dev@conference.example.com/alice"><x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="member" role="participant"/><status code="110"/></x></presence>'
    )

    const res4 = await ping4
    expect(res4.status).toBe("not-joined")
    expect(res4.rejoined).toBe(true)
    expect(muc.getRoom("dev@conference.example.com")?.joined).toBe(true)

    muc.dispose()
  })
})
