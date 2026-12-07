import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../test/FakeWebsocket"
import type { Websocket } from "../websocket/websocket"
import { parseXml } from "../xml/parseXml"
import { type ClientMessage, createPlugin, XMPPClient, type XMPPPlugin } from "./XMPPClient"
import { XMPPConnection } from "./XMPPConnection"

describe("XMPPClient", () => {
  it("manages plugin lifecycle, auto-registers Disco features, and disposes in reverse order", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const client = new XMPPClient({ connection: conn })

    const order: string[] = []
    const pluginA: XMPPPlugin = {
      name: "alpha",
      features: ["urn:example:shared", "urn:example:alpha"],
      install: () => order.push("install:alpha"),
      dispose: () => order.push("dispose:alpha"),
    }
    const pluginB: XMPPPlugin = {
      name: "beta",
      features: ["urn:example:shared", "urn:example:beta"],
      install: () => order.push("install:beta"),
      dispose: () => order.push("dispose:beta"),
    }

    client.use(pluginA).use(pluginB)
    await client.disco.ready

    expect(client.listPlugins()).toEqual(["alpha", "beta"])
    expect(client.hasPlugin("alpha")).toBe(true)
    expect(client.getPlugin("beta")).toBe(pluginB)
    expect(() => client.use(pluginA)).toThrow('Plugin "alpha" is already registered')

    const caps1 = client.disco.getOwnCapabilities().features
    expect(caps1).toContain("urn:example:shared")
    expect(caps1).toContain("urn:example:alpha")
    expect(caps1).toContain("urn:example:beta")
    const verBeforeRemove = client.disco.getCapsVer()

    // Removing alpha keeps shared feature because beta still declares it
    expect(client.removePlugin("alpha")).toBe(true)
    await client.disco.ready
    const caps2 = client.disco.getOwnCapabilities().features
    expect(caps2).toContain("urn:example:shared")
    expect(caps2).not.toContain("urn:example:alpha")
    expect(caps2).toContain("urn:example:beta")
    expect(client.disco.getCapsVer()).not.toBe(verBeforeRemove)

    // Re-add via createPlugin helper
    const customDispose = vi.fn()
    const gamma = createPlugin("gamma", () => ({ value: 42 }), {
      features: ["urn:example:gamma"],
      dispose: customDispose,
    })
    client.use(gamma)
    expect(gamma.instance?.value).toBe(42)

    await client.dispose()
    expect(customDispose).toHaveBeenCalledWith({ value: 42 })
    expect(order).toEqual(["install:alpha", "install:beta", "dispose:alpha", "dispose:beta"])
    expect(client.listPlugins()).toEqual([])
    expect(ws.isOpen).toBe(false)
    expect(ws.sent.at(-1)).toBe('<close xmlns="urn:ietf:params:xml:ns:xmpp-framing"/>')
  })

  it("delivers live, Carbon, and MUC messages through the unified pipeline and skips protocol wrappers", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const client = new XMPPClient({ connection: conn })

    const received: ClientMessage[] = []
    client.onMessage((msg) => received.push(msg))

    // 1. Live 1:1 message
    ws.receive(
      '<message xmlns="jabber:client" type="chat" id="m1" from="bob@example.com/phone" to="alice@example.com/web">' +
        '<body>Hello live</body><origin-id xmlns="urn:xmpp:sid:0" id="orig-1"/>' +
        '<stanza-id xmlns="urn:xmpp:sid:0" id="sid-1" by="alice@example.com"/></message>'
    )

    // 2. Carbon sent message (outer from matches own bare JID)
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web">' +
        '<sent xmlns="urn:xmpp:carbons:2"><forwarded xmlns="urn:xmpp:forward:0">' +
        '<message xmlns="jabber:client" type="chat" id="m2" from="alice@example.com/mobile" to="bob@example.com">' +
        '<body>Sent from phone</body><origin-id xmlns="urn:xmpp:sid:0" id="orig-2"/></message>' +
        "</forwarded></sent></message>"
    )

    // 3. Spoofed carbon from attacker — must be rejected
    ws.receive(
      '<message xmlns="jabber:client" from="mallory@evil.example" to="alice@example.com/web">' +
        '<received xmlns="urn:xmpp:carbons:2"><forwarded xmlns="urn:xmpp:forward:0">' +
        '<message xmlns="jabber:client" type="chat" from="bob@example.com" to="alice@example.com"><body>Spoofed</body></message>' +
        "</forwarded></received></message>"
    )

    // 4. MUC groupchat message
    ws.receive(
      '<message xmlns="jabber:client" type="groupchat" id="m3" from="room@conference.example.com/bob" to="alice@example.com/web">' +
        '<body>Hello room</body><stanza-id xmlns="urn:xmpp:sid:0" id="muc-sid-1" by="room@conference.example.com"/></message>'
    )

    // 5. PubSub, MAM, and direct MucSub wrappers should be skipped
    ws.receive('<message xmlns="jabber:client" from="bob@example.com"><event xmlns="http://jabber.org/protocol/pubsub#event"/></message>')
    ws.receive('<message xmlns="jabber:client" from="room@conference.example.com"><event xmlns="urn:xmpp:mucsub:0"/></message>')
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com"><result xmlns="urn:xmpp:mam:2" id="mam-1"><forwarded xmlns="urn:xmpp:forward:0"><message xmlns="jabber:client"><body>Archived</body></message></forwarded></result></message>'
    )

    expect(received).toHaveLength(3)
    expect(received[0]).toMatchObject({
      source: "live",
      id: "m1",
      originId: "orig-1",
      stanzaId: "sid-1",
      body: "Hello live",
    })
    expect(received[1]).toMatchObject({
      source: "carbon-sent",
      id: "m2",
      originId: "orig-2",
      body: "Sent from phone",
    })
    expect(received[2]).toMatchObject({
      source: "muc",
      roomJid: "room@conference.example.com",
      nick: "bob",
      stanzaId: "muc-sid-1",
      body: "Hello room",
    })

    await client.dispose()
  })

  it("deduplicates live and carbon messages by XEP-0359 origin-id and trusted stanza-id", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const client = new XMPPClient({ connection: conn })

    const received: ClientMessage[] = []
    client.onMessage((msg) => received.push(msg))

    // Live message arrives with origin-id and trusted stanza-id
    ws.receive(
      '<message xmlns="jabber:client" type="chat" from="bob@example.com/phone" to="alice@example.com/web">' +
        '<body>First copy</body><origin-id xmlns="urn:xmpp:sid:0" id="dup-orig"/>' +
        '<stanza-id xmlns="urn:xmpp:sid:0" id="dup-sid" by="alice@example.com"/></message>'
    )

    // Carbon received copy with the same origin-id -> deduplicated
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web">' +
        '<received xmlns="urn:xmpp:carbons:2"><forwarded xmlns="urn:xmpp:forward:0">' +
        '<message xmlns="jabber:client" type="chat" from="bob@example.com/phone" to="alice@example.com/web">' +
        '<body>First copy</body><origin-id xmlns="urn:xmpp:sid:0" id="dup-orig"/></message>' +
        "</forwarded></received></message>"
    )

    // Re-delivered copy matching only trusted stanza-id -> deduplicated
    ws.receive(
      '<message xmlns="jabber:client" type="chat" from="bob@example.com/phone" to="alice@example.com/web">' +
        '<body>First copy</body><stanza-id xmlns="urn:xmpp:sid:0" id="dup-sid" by="alice@example.com"/></message>'
    )

    // Untrusted stanza-id (by="mallory@evil.example") does NOT collide with a real message
    ws.receive(
      '<message xmlns="jabber:client" type="chat" from="carol@example.com/desk" to="alice@example.com/web">' +
        '<body>Distinct message</body><stanza-id xmlns="urn:xmpp:sid:0" id="dup-sid" by="mallory@evil.example"/></message>'
    )

    expect(received).toHaveLength(2)
    expect(received[0].body).toBe("First copy")
    expect(received[1].body).toBe("Distinct message")
    expect(received[1].stanzaId).toBeUndefined()

    await client.dispose()
  })

  it("sends chat messages with automatic id and XEP-0359 origin-id", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const client = new XMPPClient({ connection: conn })

    const id = client.sendChatMessage("bob@example.com", "Hey Bob")
    expect(ws.sent).toHaveLength(1)
    const sentEl = parseXml(ws.sent[0])
    expect(sentEl.tagName).toBe("message")
    expect(sentEl.getAttribute("id")).toBe(id)
    expect(sentEl.getAttribute("to")).toBe("bob@example.com")
    expect(sentEl.getAttribute("type")).toBe("chat")
    expect(sentEl.getElementsByTagName("body").item(0)?.textContent).toBe("Hey Bob")
    const originEl = sentEl.getElementsByTagName("origin-id").item(0)
    expect(originEl?.getAttribute("xmlns")).toBe("urn:xmpp:sid:0")
    expect(originEl?.getAttribute("id")).toBe(id)

    await client.dispose()
  })

  it("registers BaseXMPPPlugin instances directly via client.register() and disposes them cleanly", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const client = new XMPPClient({ connection: conn })

    const disposed = vi.fn()
    const registered = client.register("custom", { value: 7, dispose: disposed }, ["urn:example:registered"])
    await client.disco.ready

    expect(registered.value).toBe(7)
    expect(client.hasPlugin("custom")).toBe(true)
    expect(client.getPlugin<{ value: number }>("custom")).toBe(registered)
    expect(client.disco.getOwnCapabilities().features).toContain("urn:example:registered")

    const abortSpy = vi.spyOn(conn, "abort")
    client.abort()
    expect(abortSpy).toHaveBeenCalledTimes(1)

    await client.dispose()
    expect(disposed).toHaveBeenCalledTimes(1)
  })

  it("extracts XEP-0421 occupantId on inbound MUC groupchat messages", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const client = new XMPPClient({ connection: conn })

    const received: ClientMessage[] = []
    client.onMessage((msg) => received.push(msg))

    ws.receive(
      '<message xmlns="jabber:client" type="groupchat" from="room@conference.example.com/bob" id="m-occ">' +
        '<body>Hello MUC</body><occupant-id xmlns="urn:xmpp:occupant-id:0" id="occ-abc"/></message>'
    )

    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({
      source: "muc",
      roomJid: "room@conference.example.com",
      nick: "bob",
      occupantId: "occ-abc",
      body: "Hello MUC",
    })

    await client.dispose()
  })
})
