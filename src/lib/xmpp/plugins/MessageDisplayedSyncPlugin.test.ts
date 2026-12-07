import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket"
import type { Websocket } from "../../websocket/websocket"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { buildMdsDisplayedElement, MessageDisplayedSyncPlugin } from "./MessageDisplayedSyncPlugin"
import { PubSubPlugin } from "./PubSubPlugin"

describe("MessageDisplayedSyncPlugin (XEP-0490)", () => {
  it("builds displayed XML and registers urn:xmpp:mds:displayed:0+notify in DiscoPlugin", async () => {
    const el = buildMdsDisplayedElement("stanza-123", "alice@example.com")
    expect(render(el)).toBe(
      '<displayed xmlns="urn:xmpp:mds:displayed:0"><stanza-id xmlns="urn:xmpp:sid:0" id="stanza-123" by="alice@example.com"/></displayed>'
    )

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const pubsub = new PubSubPlugin(conn, { disco })
    const mds = new MessageDisplayedSyncPlugin(pubsub)

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(`${Namespaces.MDS_DISPLAYED}+notify`)

    mds.dispose()
    pubsub.dispose()
    disco.dispose()
  })

  it("fetches, marks (with whitelist publish-options), and clears displayed entries over PEP", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)
    const mds = new MessageDisplayedSyncPlugin(pubsub)

    // fetchDisplayed
    const fetchPromise = mds.fetchDisplayed()
    const fetchId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<items node="urn:xmpp:mds:displayed:0"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${fetchId}">
        <pubsub xmlns="http://jabber.org/protocol/pubsub">
          <items node="urn:xmpp:mds:displayed:0">
            <item id="bob@example.com">
              <displayed xmlns="urn:xmpp:mds:displayed:0">
                <stanza-id xmlns="urn:xmpp:sid:0" by="alice@example.com" id="msg-10"/>
              </displayed>
            </item>
          </items>
        </pubsub>
      </iq>`
    )
    expect(await fetchPromise).toEqual([{ chatJid: "bob@example.com", stanzaId: "msg-10", by: "alice@example.com" }])

    // markDisplayed for 1:1 chat defaults `by` to own bare JID and includes publish-options
    const mark1 = mds.markDisplayed("carol@example.com/phone", "msg-20")
    const mark1Id = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<publish node="urn:xmpp:mds:displayed:0"><item id="carol@example.com">')
    expect(ws.sent[1]).toContain('<stanza-id xmlns="urn:xmpp:sid:0" id="msg-20" by="alice@example.com"/>')
    expect(ws.sent[1]).toContain('<field var="pubsub#access_model"><value>whitelist</value></field>')
    expect(ws.sent[1]).toContain('<field var="pubsub#persist_items"><value>1</value></field>')
    expect(ws.sent[1]).toContain('<field var="pubsub#max_items"><value>max</value></field>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${mark1Id}"/>`)
    expect(await mark1).toEqual({ chatJid: "carol@example.com", stanzaId: "msg-20", by: "alice@example.com" })

    // markDisplayed for MUC uses room JID as `by`
    const mark2 = mds.markDisplayed("dev@conference.example.com", "muc-stanza-9", "dev@conference.example.com")
    const mark2Id = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('<stanza-id xmlns="urn:xmpp:sid:0" id="muc-stanza-9" by="dev@conference.example.com"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${mark2Id}"/>`)
    await mark2
    expect(mds.getCachedDisplayed("dev@conference.example.com")?.stanzaId).toBe("muc-stanza-9")

    // clearDisplayed retracts the item
    const clearPromise = mds.clearDisplayed("carol@example.com")
    const clearId = parseXml(ws.sent[3]).getAttribute("id")
    expect(ws.sent[3]).toContain('<retract node="urn:xmpp:mds:displayed:0" notify="true"><item id="carol@example.com"/></retract>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${clearId}"/>`)
    await clearPromise
    expect(mds.getCachedDisplayed("carol@example.com")).toBeUndefined()

    mds.dispose()
    pubsub.dispose()
  })

  it("handles PEP pushes from own bare JID, ignores spoofed senders, and processes retracts", () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)
    const onChange = vi.fn()
    const mds = new MessageDisplayedSyncPlugin(pubsub, { onDisplayedChange: onChange })

    // Spoofed sender ignored
    ws.receive(
      `<message xmlns="jabber:client" from="mallory@evil.example" to="alice@example.com/web">
        <event xmlns="http://jabber.org/protocol/pubsub#event">
          <items node="urn:xmpp:mds:displayed:0">
            <item id="bob@example.com">
              <displayed xmlns="urn:xmpp:mds:displayed:0"><stanza-id xmlns="urn:xmpp:sid:0" by="alice@example.com" id="fake"/></displayed>
            </item>
          </items>
        </event>
      </message>`
    )
    expect(onChange).not.toHaveBeenCalled()

    // Legitimate push from own bare JID
    ws.receive(
      `<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web">
        <event xmlns="http://jabber.org/protocol/pubsub#event">
          <items node="urn:xmpp:mds:displayed:0">
            <item id="bob@example.com">
              <displayed xmlns="urn:xmpp:mds:displayed:0"><stanza-id xmlns="urn:xmpp:sid:0" by="alice@example.com" id="msg-55"/></displayed>
            </item>
          </items>
        </event>
      </message>`
    )
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(mds.getCachedDisplayed("bob@example.com")).toEqual({
      chatJid: "bob@example.com",
      stanzaId: "msg-55",
      by: "alice@example.com",
    })

    // Retract event clears entry
    ws.receive(
      `<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web">
        <event xmlns="http://jabber.org/protocol/pubsub#event">
          <items node="urn:xmpp:mds:displayed:0">
            <retract id="bob@example.com"/>
          </items>
        </event>
      </message>`
    )
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange.mock.calls[1][0].removed).toEqual(["bob@example.com"])
    expect(mds.getCachedDisplayed("bob@example.com")).toBeUndefined()

    mds.dispose()
    pubsub.dispose()
  })
})
