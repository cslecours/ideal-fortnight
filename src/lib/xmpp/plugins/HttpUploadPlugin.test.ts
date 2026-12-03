import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/discoPlugin"
import { XMPPConnection } from "../XMPPConnection"
import { HttpUploadPlugin, oobElement, parseOob, sanitizeSlotHeaders } from "./HttpUploadPlugin"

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

describe("HttpUploadPlugin (XEP-0363 + XEP-0066)", () => {
  it("builds and parses XEP-0066 OOB elements", () => {
    const el = oobElement("https://upload.example.com/pic.png", "My picture")
    expect(render(el)).toBe('<x xmlns="jabber:x:oob"><url>https://upload.example.com/pic.png</url><desc>My picture</desc></x>')

    const msg = parseXml(
      '<message xmlns="jabber:client" type="chat"><body>https://upload.example.com/pic.png</body><x xmlns="jabber:x:oob"><url>https://upload.example.com/pic.png</url><desc>My picture</desc></x></message>'
    )
    expect(parseOob(msg)).toEqual({
      url: "https://upload.example.com/pic.png",
      desc: "My picture",
    })
  })

  it("filters PUT slot headers to XEP-0363 §5 allowlist (Authorization, Cookie, Expires)", () => {
    const filtered = sanitizeSlotHeaders({
      authorization: "Bearer token123\r\n",
      Cookie: "sid=abc",
      EXPIRES: "Wed, 21 Oct 2026 07:28:00 GMT",
      "X-Evil-Header": "bad",
      Host: "evil.example",
    })
    expect(filtered).toEqual({
      Authorization: "Bearer token123",
      Cookie: "sid=abc",
      Expires: "Wed, 21 Oct 2026 07:28:00 GMT",
    })
  })

  it("discovers upload service JID and max-file-size via DiscoPlugin", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.context.domain = "example.com"
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const upload = new HttpUploadPlugin(conn, { disco })

    const discoverPromise = upload.discoverUploadService()

    // 1. disco#items on domain
    const itemsId = parseXml(ws.sent[0]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="example.com" id="${itemsId}"><query xmlns="http://jabber.org/protocol/disco#items"><item jid="conference.example.com"/><item jid="upload.example.com"/></query></iq>`
    )

    // 2. disco#info on conference.example.com (no http:upload)
    await vi.waitFor(() => expect(ws.sent).toHaveLength(2))
    const confId = parseXml(ws.sent[1]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="conference.example.com" id="${confId}"><query xmlns="http://jabber.org/protocol/disco#info"><feature var="http://jabber.org/protocol/muc"/></query></iq>`
    )

    // 3. disco#info on upload.example.com (with XEP-0128 max-file-size)
    await vi.waitFor(() => expect(ws.sent).toHaveLength(3))
    const upId = parseXml(ws.sent[2]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="upload.example.com" id="${upId}"><query xmlns="http://jabber.org/protocol/disco#info"><identity category="store" type="file" name="HTTP File Upload"/><feature var="urn:xmpp:http:upload:0"/><x xmlns="jabber:x:data" type="result"><field var="FORM_TYPE" type="hidden"><value>urn:xmpp:http:upload:0</value></field><field var="max-file-size"><value>10485760</value></field></x></query></iq>`
    )

    const info = await discoverPromise
    expect(info).toEqual({ jid: "upload.example.com", maxFileSize: 10_485_760 })
    expect(upload.getUploadService()).toEqual({ jid: "upload.example.com", maxFileSize: 10_485_760 })

    disco.dispose()
  })

  it("requests slot, uploads via PUT with allowed headers + Content-Type, and returns getUrl", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const fakeFetch = vi.fn(async () => new Response(null, { status: 201 }))
    const upload = new HttpUploadPlugin(conn, {
      uploadServiceJid: "upload.example.com",
      fetchImpl: fakeFetch as unknown as typeof fetch,
    })

    const payload = new Uint8Array([10, 20, 30, 40])
    const uploadPromise = upload.uploadFile(payload, "hello.bin", "application/octet-stream")

    const reqIq = parseXml(ws.sent[0])
    expect(reqIq.getAttribute("to")).toBe("upload.example.com")
    expect(ws.sent[0]).toContain(
      '<request xmlns="urn:xmpp:http:upload:0" filename="hello.bin" size="4" content-type="application/octet-stream"/>'
    )

    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="upload.example.com" id="${reqIq.getAttribute("id")}"><slot xmlns="urn:xmpp:http:upload:0"><put url="https://upload.example.com/put/hello.bin"><header name="Authorization">Basic abc</header><header name="X-Disallowed">nope</header></put><get url="https://upload.example.com/get/hello.bin"/></slot></iq>`
    )

    const getUrl = await uploadPromise
    expect(getUrl).toBe("https://upload.example.com/get/hello.bin")
    expect(fakeFetch).toHaveBeenCalledTimes(1)
    const [calledUrl, calledInit] = fakeFetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(calledUrl).toBe("https://upload.example.com/put/hello.bin")
    expect(calledInit.method).toBe("PUT")
    expect(calledInit.headers).toEqual({
      Authorization: "Basic abc",
      "Content-Type": "application/octet-stream",
    })
  })
})
