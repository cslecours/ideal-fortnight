import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import type { XMPPPluginAPI } from "../XMPP.api"
import { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { buildVCardElement, parseVCard, VCardTempPlugin } from "./VCardPlugin"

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

  it("rejects with StanzaError when server returns an IQ error", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const plugin = new VCardTempPlugin(conn)

    const retrievePromise = plugin.retrieveInfo("missing@example.com")
    const retrieveId = parseXml(ws.sent[0]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="error" id="${retrieveId}">` +
        '<error type="cancel"><item-not-found xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>'
    )
    await expect(retrievePromise).rejects.toBeInstanceOf(StanzaError)

    const setPromise = plugin.setInfo({ fn: "Fail" })
    const setId = parseXml(ws.sent[1]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="error" id="${setId}">` +
        '<error type="cancel"><not-allowed xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>'
    )
    await expect(setPromise).rejects.toBeInstanceOf(StanzaError)
  })
})
