import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import { bytesToB64 } from "../../crypto/b64"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { DiscoPlugin } from "../disco/discoPlugin"
import { Namespaces } from "../namespaces"
import { PubSubPlugin } from "../pubsub/PubSubPlugin"
import { XMPPConnection } from "../XMPPConnection"
import { AvatarPlugin, sha1Hex } from "./AvatarPlugin"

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

describe("AvatarPlugin (XEP-0084)", () => {
  it("registers urn:xmpp:avatar:metadata+notify in DiscoPlugin", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const pubsub = new PubSubPlugin(conn, { disco })
    const avatar = new AvatarPlugin(pubsub)

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(`${Namespaces.AVATAR_METADATA}+notify`)

    avatar.dispose()
    pubsub.dispose()
    disco.dispose()
  })

  it("publishes avatar data then metadata keyed by SHA-1 hash and caches it", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)
    const avatar = new AvatarPlugin(pubsub)

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const expectedHash = await sha1Hex(pngBytes)
    const expectedB64 = bytesToB64(pngBytes)

    const publishPromise = avatar.publishAvatar(pngBytes, "image/png", { width: 64, height: 64 })

    // Wait for sha1Hex microtask to flush and first IQ (avatar:data) to be sent
    await vi.waitFor(() => expect(ws.sent).toHaveLength(1))
    const dataIq = parseXml(ws.sent[0])
    expect(ws.sent[0]).toContain(
      `<publish node="urn:xmpp:avatar:data"><item id="${expectedHash}"><data xmlns="urn:xmpp:avatar:data">${expectedB64}</data></item></publish>`
    )
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${dataIq.getAttribute("id")}"/>`)

    // Second IQ (avatar:metadata)
    await vi.waitFor(() => expect(ws.sent).toHaveLength(2))
    const metaIq = parseXml(ws.sent[1])
    expect(ws.sent[1]).toContain(`<publish node="urn:xmpp:avatar:metadata"><item id="${expectedHash}">`)
    expect(ws.sent[1]).toContain(`type="image/png"`)
    expect(ws.sent[1]).toContain(`bytes="${pngBytes.byteLength}"`)
    expect(ws.sent[1]).toContain('width="64"')
    expect(ws.sent[1]).toContain('height="64"')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${metaIq.getAttribute("id")}"/>`)

    const info = await publishPromise
    expect(info).toEqual({
      id: expectedHash,
      type: "image/png",
      bytes: pngBytes.byteLength,
      width: 64,
      height: 64,
    })
    expect(avatar.getCachedAvatar(expectedHash)?.base64).toBe(expectedB64)

    avatar.dispose()
    pubsub.dispose()
  })

  it("receives PEP metadata updates, fetches avatar data on demand, verifies SHA-1, and serves cache hits", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)
    const onMetadata = vi.fn()
    const avatar = new AvatarPlugin(pubsub, { onAvatarMetadata: onMetadata })

    const rawBytes = new Uint8Array([1, 2, 3, 4, 5, 6])
    const hash = await sha1Hex(rawBytes)
    const b64 = bytesToB64(rawBytes)

    ws.receive(
      `<message xmlns="jabber:client" from="bob@example.com" to="alice@example.com/web"><event xmlns="http://jabber.org/protocol/pubsub#event"><items node="urn:xmpp:avatar:metadata"><item id="${hash}"><metadata xmlns="urn:xmpp:avatar:metadata"><info id="${hash}" type="image/webp" bytes="6" width="32" height="32"/></metadata></item></items></event></message>`
    )

    expect(onMetadata).toHaveBeenCalledTimes(1)
    expect(onMetadata.mock.calls[0][0].jid).toBe("bob@example.com")
    expect(onMetadata.mock.calls[0][0].primary).toEqual({
      id: hash,
      type: "image/webp",
      bytes: 6,
      width: 32,
      height: 32,
    })

    // Fetch avatar data on demand
    const fetchPromise = avatar.fetchAvatarData("bob@example.com", hash, "image/webp")
    expect(ws.sent).toHaveLength(1)
    const fetchIq = parseXml(ws.sent[0])
    expect(fetchIq.getAttribute("to")).toBe("bob@example.com")
    expect(ws.sent[0]).toContain(`<items node="urn:xmpp:avatar:data"><item id="${hash}"/></items>`)
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="bob@example.com" id="${fetchIq.getAttribute("id")}"><pubsub xmlns="http://jabber.org/protocol/pubsub"><items node="urn:xmpp:avatar:data"><item id="${hash}"><data xmlns="urn:xmpp:avatar:data">${b64}</data></item></items></pubsub></iq>`
    )

    const fetched = await fetchPromise
    expect(fetched?.id).toBe(hash)
    expect(Array.from(fetched?.bytes ?? [])).toEqual([1, 2, 3, 4, 5, 6])

    // Second fetch hits SHA-1 cache without sending another IQ
    const cached = await avatar.fetchAvatarData("bob@example.com", hash, "image/webp")
    expect(cached).toBe(fetched)
    expect(ws.sent).toHaveLength(1)

    // Empty <metadata/> signals cleared avatar
    ws.receive(
      '<message xmlns="jabber:client" from="bob@example.com" to="alice@example.com/web"><event xmlns="http://jabber.org/protocol/pubsub#event"><items node="urn:xmpp:avatar:metadata"><item id="empty"><metadata xmlns="urn:xmpp:avatar:metadata"/></item></items></event></message>'
    )
    expect(onMetadata).toHaveBeenCalledTimes(2)
    expect(onMetadata.mock.calls[1][0].primary).toBeNull()

    avatar.dispose()
    pubsub.dispose()
  })

  it("rejects fetched avatar data if SHA-1 hash does not match itemId", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const pubsub = new PubSubPlugin(conn)
    const avatar = new AvatarPlugin(pubsub)

    const badHash = "0000000000000000000000000000000000000000"
    const promise = avatar.fetchAvatarData("bob@example.com", badHash)
    const id = parseXml(ws.sent[0]).getAttribute("id")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="bob@example.com" id="${id}"><pubsub xmlns="http://jabber.org/protocol/pubsub"><items node="urn:xmpp:avatar:data"><item id="${badHash}"><data xmlns="urn:xmpp:avatar:data">${bytesToB64(new Uint8Array([9, 9, 9]))}</data></item></items></pubsub></iq>`
    )

    await expect(promise).rejects.toThrow("SHA-1 hash mismatch")

    avatar.dispose()
    pubsub.dispose()
  })
})
