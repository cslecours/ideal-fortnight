import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket"
import type { Websocket } from "../../websocket/websocket"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { buildCapabilities, toVerHash } from "../disco/caps/capabilities"
import { capabilitiesCache } from "../disco/caps/capabilitiesCache"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { ChatStatesPlugin, chatStateElement, parseChatState } from "./ChatStatesPlugin"

describe("ChatStatesPlugin (XEP-0085)", () => {
  it("builds chatStateElement() and registers chatstates feature in DiscoPlugin", async () => {
    expect(render(chatStateElement("active"))).toBe('<active xmlns="http://jabber.org/protocol/chatstates"/>')
    expect(render(chatStateElement("composing"))).toBe('<composing xmlns="http://jabber.org/protocol/chatstates"/>')

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const chatStates = new ChatStatesPlugin(conn, { disco })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(Namespaces.CHATSTATES)

    chatStates.dispose()
    disco.dispose()
  })

  it("parses incoming chat states, ignores error messages, and emits onChatState events", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const onChatState = vi.fn()
    const chatStates = new ChatStatesPlugin(conn, { onChatState })

    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat"><composing xmlns="http://jabber.org/protocol/chatstates"/></message>'
    )
    expect(onChatState).toHaveBeenCalledTimes(1)
    expect(onChatState.mock.calls[0][0]).toMatchObject({
      from: "bob@example.com/phone",
      state: "composing",
      type: "chat",
      hasBody: false,
    })

    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat"><body>Hello!</body><active xmlns="http://jabber.org/protocol/chatstates"/></message>'
    )
    expect(onChatState).toHaveBeenCalledTimes(2)
    expect(onChatState.mock.calls[1][0]).toMatchObject({
      state: "active",
      hasBody: true,
    })

    // Error messages are ignored
    const errMsg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com" type="error"><composing xmlns="http://jabber.org/protocol/chatstates"/></message>'
    )
    expect(parseChatState(errMsg)).toBeUndefined()

    chatStates.dispose()
  })

  it("sends standalone notifications with <no-store/> and skips peers known not to support XEP-0085", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const chatStates = new ChatStatesPlugin(conn, { disco, checkPeerSupport: true })

    // Cache a peer capability set WITHOUT chatstates
    const noChatStatesCaps = buildCapabilities([{ category: "client", type: "pc", name: "Minimal" }], [Namespaces.DISCO_INFO])
    const noVer = await toVerHash(noChatStatesCaps)
    capabilitiesCache.set(noVer, noChatStatesCaps)

    ws.receive(
      `<presence xmlns="jabber:client" from="minimal@example.com/pc" to="alice@example.com/web"><c xmlns="http://jabber.org/protocol/caps" hash="sha-1" node="https://minimal.example" ver="${noVer}"/></presence>`
    )

    // Suppressed for peer whose cached caps lack XEP-0085
    expect(chatStates.sendNotification("minimal@example.com/pc", "composing")).toBe(false)
    expect(ws.sent).toHaveLength(0)

    // Allowed for peer without negative caps
    expect(chatStates.sendNotification("bob@example.com", "composing")).toBe(true)
    expect(ws.sent).toHaveLength(1)
    expect(ws.sent[0]).toContain('<composing xmlns="http://jabber.org/protocol/chatstates"/>')
    expect(ws.sent[0]).toContain('<no-store xmlns="urn:xmpp:hints"/>')

    // sendNotificationIfSupported respects active disco check
    expect(await chatStates.sendNotificationIfSupported("minimal@example.com/pc", "paused")).toBe(false)
    expect(ws.sent).toHaveLength(1)

    chatStates.dispose()
    disco.dispose()
  })
})
