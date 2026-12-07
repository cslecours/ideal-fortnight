import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket"
import type { Websocket } from "../../websocket/websocket"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { NicknamePlugin, nickElement, parseNick } from "./NicknamePlugin"
import { PubSubPlugin } from "./PubSubPlugin"

describe("NicknamePlugin (XEP-0172)", () => {
  it("builds and parses <nick/> elements directly or embedded in presence/message stanzas", () => {
    expect(render(nickElement("Alice"))).toBe('<nick xmlns="http://jabber.org/protocol/nick">Alice</nick>')

    expect(parseNick(parseXml('<nick xmlns="http://jabber.org/protocol/nick">Alice</nick>'))).toBe("Alice")
    expect(
      parseNick(
        parseXml('<presence xmlns="jabber:client" type="subscribe"><nick xmlns="http://jabber.org/protocol/nick">Bob</nick></presence>')
      )
    ).toBe("Bob")
    expect(parseNick(parseXml('<nick xmlns="http://jabber.org/protocol/nick">   </nick>'))).toBeUndefined()
  })

  it("advertises +notify, fetches, publishes, clears, and tracks PEP nickname notifications", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const pubsub = new PubSubPlugin(conn, { disco })
    const onNickname = vi.fn()
    const nicknames = new NicknamePlugin(pubsub, { onNickname })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(`${Namespaces.NICK}+notify`)

    // setNickname
    const setPromise = nicknames.setNickname("Alice L.")
    const setId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain(
      '<publish node="http://jabber.org/protocol/nick"><item id="current"><nick xmlns="http://jabber.org/protocol/nick">Alice L.</nick></item></publish>'
    )
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${setId}"/>`)
    await setPromise
    expect(nicknames.getCachedNickname("alice@example.com/web")).toBe("Alice L.")

    // getNickname for a contact
    const getPromise = nicknames.getNickname("bob@example.com/phone")
    const getId = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('to="bob@example.com"')
    expect(ws.sent[1]).toContain('<items node="http://jabber.org/protocol/nick"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="bob@example.com" id="${getId}">
        <pubsub xmlns="http://jabber.org/protocol/pubsub">
          <items node="http://jabber.org/protocol/nick">
            <item id="current"><nick xmlns="http://jabber.org/protocol/nick">Bobby</nick></item>
          </items>
        </pubsub>
      </iq>`
    )
    expect(await getPromise).toBe("Bobby")
    expect(nicknames.getCachedNickname("bob@example.com")).toBe("Bobby")

    // Inbound PEP push updates cache & notifies listener
    ws.receive(
      `<message xmlns="jabber:client" from="bob@example.com" to="alice@example.com/web">
        <event xmlns="http://jabber.org/protocol/pubsub#event">
          <items node="http://jabber.org/protocol/nick">
            <item id="current"><nick xmlns="http://jabber.org/protocol/nick">Robert</nick></item>
          </items>
        </event>
      </message>`
    )
    expect(onNickname).toHaveBeenCalledWith({ jid: "bob@example.com", nick: "Robert" })
    expect(nicknames.getCachedNickname("bob@example.com")).toBe("Robert")

    // Inbound retract clears cache and emits null
    ws.receive(
      `<message xmlns="jabber:client" from="bob@example.com" to="alice@example.com/web">
        <event xmlns="http://jabber.org/protocol/pubsub#event">
          <items node="http://jabber.org/protocol/nick">
            <retract id="current"/>
          </items>
        </event>
      </message>`
    )
    expect(onNickname).toHaveBeenCalledWith({ jid: "bob@example.com", nick: null })
    expect(nicknames.getCachedNickname("bob@example.com")).toBeUndefined()

    // clearNickname retracts own item
    const clearPromise = nicknames.clearNickname()
    const clearId = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('<retract node="http://jabber.org/protocol/nick" notify="true"><item id="current"/></retract>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${clearId}"/>`)
    await clearPromise
    expect(nicknames.getCachedNickname("alice@example.com")).toBeUndefined()

    nicknames.dispose()
    pubsub.dispose()
    disco.dispose()
  })
})
