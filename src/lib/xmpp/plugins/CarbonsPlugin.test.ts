import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { XMPPConnection } from "../XMPPConnection"
import { CarbonsPlugin, disableCarbon, enableCarbon, parseCarbonMessage, privateCarbonHint } from "./CarbonsPlugin"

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

describe("CarbonsPlugin (XEP-0280)", () => {
  it("builds enable, disable, and private hint elements", () => {
    expect(render(enableCarbon())).toBe('<enable xmlns="urn:xmpp:carbons:2"/>')
    expect(render(disableCarbon())).toBe('<disable xmlns="urn:xmpp:carbons:2"/>')
    expect(render(privateCarbonHint())).toBe('<private xmlns="urn:xmpp:carbons:2"/>')
  })

  it("unwraps valid <sent> and <received> carbon messages from own bare JID or omitted from", () => {
    const receivedXml = `
      <message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web" type="chat">
        <received xmlns="urn:xmpp:carbons:2">
          <forwarded xmlns="urn:xmpp:forward:0">
            <delay xmlns="urn:xmpp:delay" stamp="2026-06-01T12:00:00.000Z"/>
            <message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/mobile" id="m1" type="chat">
              <body>Hey from Bob</body>
            </message>
          </forwarded>
        </received>
      </message>`

    const received = parseCarbonMessage(parseXml(receivedXml), "alice@example.com")
    expect(received).toBeDefined()
    expect(received?.direction).toBe("received")
    expect(received?.from).toBe("bob@example.com/phone")
    expect(received?.to).toBe("alice@example.com/mobile")
    expect(received?.id).toBe("m1")
    expect(received?.body).toBe("Hey from Bob")
    expect(received?.delay?.stamp.toISOString()).toBe("2026-06-01T12:00:00.000Z")

    const sentXml = `
      <message xmlns="jabber:client" to="alice@example.com/web" type="chat">
        <sent xmlns="urn:xmpp:carbons:2">
          <forwarded xmlns="urn:xmpp:forward:0">
            <message xmlns="jabber:client" from="alice@example.com/mobile" to="bob@example.com" id="m2" type="chat">
              <body>Sent from my phone</body>
            </message>
          </forwarded>
        </sent>
      </message>`

    const sent = parseCarbonMessage(parseXml(sentXml), "alice@example.com")
    expect(sent?.direction).toBe("sent")
    expect(sent?.body).toBe("Sent from my phone")
  })

  it("reads only the direct <body> child and ignores nested <fallback><body/></fallback> elements", () => {
    const replyCarbonXml = `
      <message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web" type="chat">
        <received xmlns="urn:xmpp:carbons:2">
          <forwarded xmlns="urn:xmpp:forward:0">
            <message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com" id="m-reply" type="chat">
              <fallback xmlns="urn:xmpp:fallback:0" for="urn:xmpp:reply:0"><body start="0" end="8"/></fallback>
              <body>&gt; Hi\nActual reply</body>
            </message>
          </forwarded>
        </received>
      </message>`

    const parsed = parseCarbonMessage(parseXml(replyCarbonXml), "alice@example.com")
    expect(parsed?.body).toBe("> Hi\nActual reply")
  })

  it("rejects spoofed carbon messages whose outer 'from' does not match own bare JID (XEP-0280 §9)", () => {
    const spoofedXml = `
      <message xmlns="jabber:client" from="mallory@evil.example" to="alice@example.com/web" type="chat">
        <received xmlns="urn:xmpp:carbons:2">
          <forwarded xmlns="urn:xmpp:forward:0">
            <message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com/mobile" type="chat">
              <body>Spoofed!</body>
            </message>
          </forwarded>
        </received>
      </message>`

    expect(parseCarbonMessage(parseXml(spoofedXml), "alice@example.com")).toBeUndefined()
  })

  it("supports enable(), disable(), and dispatches only validated carbons to onCarbon listeners", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const onCarbon = vi.fn()
    const carbons = new CarbonsPlugin(conn, { autoEnable: false, onCarbon })

    const enablePromise = carbons.enable()
    const enableId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<enable xmlns="urn:xmpp:carbons:2"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${enableId}"/>`)
    await enablePromise
    expect(carbons.enabled).toBe(true)

    // Spoofed carbon is ignored
    ws.receive(
      '<message xmlns="jabber:client" from="mallory@evil.example" to="alice@example.com/web"><received xmlns="urn:xmpp:carbons:2"><forwarded xmlns="urn:xmpp:forward:0"><message xmlns="jabber:client" from="bob@example.com"><body>Fake</body></message></forwarded></received></message>'
    )
    expect(onCarbon).not.toHaveBeenCalled()

    // Legitimate carbon is delivered
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web"><sent xmlns="urn:xmpp:carbons:2"><forwarded xmlns="urn:xmpp:forward:0"><message xmlns="jabber:client" from="alice@example.com/phone" to="bob@example.com"><body>Real</body></message></forwarded></sent></message>'
    )
    expect(onCarbon).toHaveBeenCalledTimes(1)
    expect(onCarbon.mock.calls[0][0].direction).toBe("sent")
    expect(onCarbon.mock.calls[0][0].body).toBe("Real")

    const disablePromise = carbons.disable()
    const disableId = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<disable xmlns="urn:xmpp:carbons:2"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${disableId}"/>`)
    await disablePromise
    expect(carbons.enabled).toBe(false)

    carbons.dispose()
  })
})
