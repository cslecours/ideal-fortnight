import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { getTrustedStanzaId, originIdElement, parseStanzaIds, stanzaIdElement } from "./stanzaIds"

describe("XEP-0359 Stanza IDs", () => {
  it("builds <origin-id> (explicit and auto-generated UUID) and <stanza-id> elements", () => {
    expect(render(originIdElement("orig-123"))).toBe('<origin-id xmlns="urn:xmpp:sid:0" id="orig-123"/>')
    expect(render(stanzaIdElement("sid-1", "alice@example.com"))).toBe(
      '<stanza-id xmlns="urn:xmpp:sid:0" id="sid-1" by="alice@example.com"/>'
    )

    const generated = originIdElement()
    expect(generated.tagName).toBe("origin-id")
    expect(generated.attrs?.xmlns).toBe("urn:xmpp:sid:0")
    expect(typeof generated.attrs?.id).toBe("string")
    expect(String(generated.attrs?.id ?? "").length).toBeGreaterThan(0)
  })

  it("parses origin-id and multiple stanza-id elements while ignoring nested ones", () => {
    const msg = parseXml(`
      <message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com" type="chat">
        <body>Hello</body>
        <origin-id xmlns="urn:xmpp:sid:0" id="client-origin-42"/>
        <stanza-id xmlns="urn:xmpp:sid:0" id="spoofed-id" by="mallory@evil.example"/>
        <stanza-id xmlns="urn:xmpp:sid:0" id="archive-id-99" by="alice@example.com"/>
        <forwarded xmlns="urn:xmpp:forward:0">
          <message xmlns="jabber:client">
            <origin-id xmlns="urn:xmpp:sid:0" id="nested-should-be-ignored"/>
            <stanza-id xmlns="urn:xmpp:sid:0" id="nested-sid" by="alice@example.com"/>
          </message>
        </forwarded>
      </message>
    `)

    const parsed = parseStanzaIds(msg)
    expect(parsed.originId).toBe("client-origin-42")
    expect(parsed.stanzaIds).toEqual([
      { id: "spoofed-id", by: "mallory@evil.example" },
      { id: "archive-id-99", by: "alice@example.com" },
    ])
  })

  it("enforces XEP-0359 §5 trusted 'by' validation for 1:1 and MUC archives", () => {
    const oneToOne = parseXml(`
      <message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/web" type="chat">
        <stanza-id xmlns="urn:xmpp:sid:0" id="fake-id" by="bob@example.com"/>
        <stanza-id xmlns="urn:xmpp:sid:0" id="real-id" by="alice@example.com"/>
      </message>
    `)
    expect(getTrustedStanzaId(oneToOne, "alice@example.com/web")).toBe("real-id")
    expect(getTrustedStanzaId(oneToOne, "carol@example.com")).toBeUndefined()

    const mucMsg = parseXml(`
      <message xmlns="jabber:client" from="dev@conference.example.com/bob" to="alice@example.com/web" type="groupchat">
        <stanza-id xmlns="urn:xmpp:sid:0" id="spoof-muc" by="alice@example.com"/>
        <stanza-id xmlns="urn:xmpp:sid:0" id="room-archive-7" by="dev@conference.example.com"/>
      </message>
    `)
    expect(getTrustedStanzaId(mucMsg, "dev@conference.example.com")).toBe("room-archive-7")
  })
})
