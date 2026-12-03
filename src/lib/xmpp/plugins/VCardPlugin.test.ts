import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import type { XMPPPluginAPI } from "../XMPP.api"
import { StanzaError } from "../xmpp.errors"
import { buildVCardElement, parseVCard, VCardTempPlugin } from "./VCardPlugin"

describe("XEP-0054 VCardTempPlugin", () => {
  it("parses <PHOTO> <TYPE> and <BINVAL> children separately along with standard vCard fields", async () => {
    const sent: XmlElement[] = []
    const mockXmpp = {
      async sendIq(_type: "get" | "set", _attrs: Record<string, unknown>, stanza: XmlElement) {
        sent.push(stanza)
        return parseXml(
          '<iq xmlns="jabber:client" type="result" id="vc-1">' +
            '<vCard xmlns="vcard-temp">' +
            "<FN>Alice Example</FN>" +
            "<NICKNAME>alice</NICKNAME>" +
            "<N><FAMILY>Example</FAMILY><GIVEN>Alice</GIVEN><MIDDLE>M</MIDDLE></N>" +
            "<EMAIL><INTERNET/><PREF/><USERID>alice@example.com</USERID></EMAIL>" +
            "<ROLE>Engineer</ROLE>" +
            "<PHOTO><TYPE>image/png</TYPE><BINVAL>iVBORw0K\nGg==</BINVAL></PHOTO>" +
            "</vCard></iq>"
        )
      },
    } as unknown as XMPPPluginAPI

    const plugin = new VCardTempPlugin(mockXmpp)
    const vcard = await plugin.retrieveInfo("alice@example.com")

    expect(vcard).toEqual({
      fn: "Alice Example",
      nickname: "alice",
      n: { family: "Example", given: "Alice", middle: "M" },
      email: "alice@example.com",
      role: "Engineer",
      photo: { type: "image/png", binval: "iVBORw0KGg==" },
    })
  })

  it("publishes vCards via setInfo() iq set and round-trips through buildVCardElement/parseVCard", async () => {
    const sent: Array<{ type: string; xml: string }> = []
    const mockXmpp = {
      async sendIq(type: "get" | "set", _attrs: Record<string, unknown>, stanza: XmlElement) {
        sent.push({ type, xml: render(stanza) })
        return parseXml('<iq xmlns="jabber:client" type="result" id="vc-set-1"/>')
      },
    } as unknown as XMPPPluginAPI

    const plugin = new VCardTempPlugin(mockXmpp)
    await plugin.setInfo({
      fn: "Bob Builder",
      n: { family: "Builder", given: "Bob" },
      email: "bob@example.com",
      photo: { type: "image/jpeg", binval: "/9j/4AAQ" },
    })

    expect(sent).toHaveLength(1)
    expect(sent[0].type).toBe("set")
    expect(sent[0].xml).toContain('<vCard xmlns="vcard-temp">')
    expect(sent[0].xml).toContain("<PHOTO><TYPE>image/jpeg</TYPE><BINVAL>/9j/4AAQ</BINVAL></PHOTO>")

    const reparsed = parseVCard(parseXml(render(buildVCardElement({ fn: "Bob", photo: { extval: "https://example.com/a.png" } }))))
    expect(reparsed).toEqual({ fn: "Bob", photo: { extval: "https://example.com/a.png" } })
  })

  it("throws StanzaError via detectErrors() when server returns an IQ error", async () => {
    const mockXmpp = {
      async sendIq() {
        return parseXml(
          '<iq xmlns="jabber:client" type="error" id="vc-err">' +
            '<error type="cancel"><item-not-found xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>'
        )
      },
    } as unknown as XMPPPluginAPI

    const plugin = new VCardTempPlugin(mockXmpp)
    await expect(plugin.retrieveInfo("missing@example.com")).rejects.toBeInstanceOf(StanzaError)
    await expect(plugin.setInfo({ fn: "Fail" })).rejects.toBeInstanceOf(StanzaError)
  })
})
