import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket"
import type { Websocket } from "../../websocket/websocket"
import { parseXml } from "../../xml/parseXml"
import { XMPPConnection } from "../XMPPConnection"
import { PresencePlugin, parsePresence } from "./PresencePlugin"

describe("PresencePlugin (RFC 6121 §4)", () => {
  it("parses available presence with show, status, priority, and resource", () => {
    const info = parsePresence(
      parseXml(
        '<presence xmlns="jabber:client" from="bob@example.com/phone"><show>away</show><status>In a meeting</status><priority>5</priority></presence>'
      )
    )
    expect(info).toMatchObject({
      from: "bob@example.com/phone",
      bareJid: "bob@example.com",
      resource: "phone",
      type: "available",
      show: "away",
      status: "In a meeting",
      priority: 5,
    })
  })

  it("tracks multiple resources per bare JID, ranks best presence, and clears on unavailable / disconnect", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const presence = new PresencePlugin(conn)

    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/phone"><show>away</show><priority>5</priority></presence>')
    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/desktop"><show>chat</show><priority>10</priority></presence>')

    expect(presence.isOnline("bob@example.com")).toBe(true)
    expect(presence.getResources("bob@example.com").map((r) => r.resource)).toEqual(["desktop", "phone"])
    expect(presence.getBestPresence("bob@example.com")?.resource).toBe("desktop")

    // Desktop goes offline -> phone remains online
    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/desktop" type="unavailable"/>')
    expect(presence.isOnline("bob@example.com")).toBe(true)
    expect(presence.getBestPresence("bob@example.com")?.resource).toBe("phone")

    // Phone goes offline -> bare JID is now offline
    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/phone" type="unavailable"/>')
    expect(presence.isOnline("bob@example.com")).toBe(false)
    expect(presence.getBestPresence("bob@example.com")).toBeUndefined()

    // Re-add resource, then disconnect clears all tracked presence
    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/web"/>')
    expect(presence.isOnline("bob@example.com")).toBe(true)
    await conn.disconnect()
    expect(presence.isOnline("bob@example.com")).toBe(false)

    presence.dispose()
  })

  it("fires onSubscriptionRequest only on type='subscribe' and sends RFC 6121 available/unavailable presence", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const presence = new PresencePlugin(conn)
    const onSub = vi.fn()
    presence.onSubscriptionRequest(onSub)

    ws.receive('<presence xmlns="jabber:client" from="bob@example.com/web"/>')
    expect(onSub).not.toHaveBeenCalled()

    ws.receive('<presence xmlns="jabber:client" from="carol@example.com" type="subscribe"><status>Let us chat</status></presence>')
    expect(onSub).toHaveBeenCalledTimes(1)
    expect(onSub.mock.calls[0][0]).toBe("carol@example.com")
    expect(onSub.mock.calls[0][1]).toBe("Let us chat")

    presence.setPresence({ show: "dnd", status: "Focus", priority: 2 })
    const sentAvail = parseXml(ws.sent[0])
    expect(sentAvail.getAttribute("type")).toBeNull()
    expect(sentAvail.getElementsByTagName("show").item(0)?.textContent).toBe("dnd")
    expect(sentAvail.getElementsByTagName("status").item(0)?.textContent).toBe("Focus")
    expect(sentAvail.getElementsByTagName("priority").item(0)?.textContent).toBe("2")

    presence.setUnavailable("Bye")
    const sentUnavail = parseXml(ws.sent[1])
    expect(sentUnavail.getAttribute("type")).toBe("unavailable")
    expect(sentUnavail.getElementsByTagName("status").item(0)?.textContent).toBe("Bye")

    presence.dispose()
  })
})
