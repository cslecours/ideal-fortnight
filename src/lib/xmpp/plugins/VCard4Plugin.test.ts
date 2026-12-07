import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket.js"
import type { Websocket } from "../../websocket/websocket.js"
import { parseXml } from "../../xml/parseXml.js"
import { render } from "../../xml/render.js"
import { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { Namespaces } from "../namespaces.js"
import { XMPPConnection } from "../XMPPConnection.js"
import { PubSubPlugin } from "./PubSubPlugin.js"
import { buildVCard4Element, parseVCard4, VCard4Plugin } from "./VCard4Plugin.js"

describe("VCard4Plugin (XEP-0292)", () => {
  it("builds and parses RFC 6351 / XEP-0292 vCard4 XML round-trip", () => {
    const xml = render(
      buildVCard4Element({
        fn: "Alice Smith",
        nickname: "Alice",
        n: { surname: "Smith", given: "Alice" },
        emails: ["alice@example.com"],
        tels: ["tel:+1-555-0100"],
        impps: ["xmpp:alice@example.com"],
        urls: ["https://alice.example"],
        title: "Staff Engineer",
        org: "Acme",
        bday: "1990-01-15",
        tz: "America/Toronto",
      })
    )
    expect(xml).toContain('<vcard xmlns="urn:ietf:params:xml:ns:vcard-4.0">')
    expect(xml).toContain("<fn><text>Alice Smith</text></fn>")
    expect(xml).toContain("<email><text>alice@example.com</text></email>")

    const parsed = parseVCard4(parseXml(xml))
    expect(parsed).toEqual({
      fn: "Alice Smith",
      nickname: "Alice",
      n: { surname: "Smith", given: "Alice" },
      emails: ["alice@example.com"],
      tels: ["tel:+1-555-0100"],
      impps: ["xmpp:alice@example.com"],
      urls: ["https://alice.example"],
      title: "Staff Engineer",
      org: "Acme",
      bday: "1990-01-15",
      tz: "America/Toronto",
    })
  })

  it("advertises +notify, fetches, publishes, clears, and tracks PEP vCard4 notifications", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const pubsub = new PubSubPlugin(conn, { disco })
    const onUpdate = vi.fn()
    const vcard4 = new VCard4Plugin(pubsub, { onVCardUpdate: onUpdate })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(`${Namespaces.VCARD4_PEP}+notify`)

    // setVCard
    const setPromise = vcard4.setVCard({ fn: "Alice Smith", role: "Lead" })
    const setId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<publish node="urn:xmpp:vcard4"><item id="current"><vcard xmlns="urn:ietf:params:xml:ns:vcard-4.0">')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${setId}"/>`)
    await setPromise
    expect(vcard4.getCachedVCard("alice@example.com")).toEqual({ fn: "Alice Smith", role: "Lead" })

    // getVCard for a contact
    const getPromise = vcard4.getVCard("bob@example.com/phone")
    const getId = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('to="bob@example.com"')
    expect(ws.sent[1]).toContain('<items node="urn:xmpp:vcard4"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="bob@example.com" id="${getId}">
        <pubsub xmlns="http://jabber.org/protocol/pubsub">
          <items node="urn:xmpp:vcard4">
            <item id="current"><vcard xmlns="urn:ietf:params:xml:ns:vcard-4.0"><fn><text>Bob Jones</text></fn></vcard></item>
          </items>
        </pubsub>
      </iq>`
    )
    expect(await getPromise).toEqual({ fn: "Bob Jones" })

    // Inbound PEP push
    ws.receive(
      `<message xmlns="jabber:client" from="bob@example.com" to="alice@example.com/web">
        <event xmlns="http://jabber.org/protocol/pubsub#event">
          <items node="urn:xmpp:vcard4">
            <item id="current"><vcard xmlns="urn:ietf:params:xml:ns:vcard-4.0"><fn><text>Robert Jones</text></fn></vcard></item>
          </items>
        </event>
      </message>`
    )
    expect(onUpdate).toHaveBeenCalledWith({ jid: "bob@example.com", vcard: { fn: "Robert Jones" } })
    expect(vcard4.getCachedVCard("bob@example.com")?.fn).toBe("Robert Jones")

    // clearVCard
    const clearPromise = vcard4.clearVCard()
    const clearId = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('<retract node="urn:xmpp:vcard4" notify="true"><item id="current"/></retract>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${clearId}"/>`)
    await clearPromise
    expect(vcard4.getCachedVCard("alice@example.com")).toBeUndefined()

    vcard4.dispose()
    pubsub.dispose()
    disco.dispose()
  })
})
