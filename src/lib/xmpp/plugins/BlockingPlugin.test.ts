import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { XMPPConnection } from "../XMPPConnection"
import { BlockingPlugin, blockElement, blocklistQueryElement, unblockElement } from "./BlockingPlugin"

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

describe("BlockingPlugin (XEP-0191)", () => {
  it("builds blocklist, block, and unblock elements", () => {
    expect(render(blocklistQueryElement())).toBe('<blocklist xmlns="urn:xmpp:blocking"/>')
    expect(render(blockElement(["spam@evil.example"]))).toBe('<block xmlns="urn:xmpp:blocking"><item jid="spam@evil.example"/></block>')
    expect(render(unblockElement(["spam@evil.example"]))).toBe(
      '<unblock xmlns="urn:xmpp:blocking"><item jid="spam@evil.example"/></unblock>'
    )
    expect(render(unblockElement())).toBe('<unblock xmlns="urn:xmpp:blocking"/>')
  })

  it("retrieves blocklist, blocks JIDs, unblocks JIDs, and unblocks all", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const blocking = new BlockingPlugin(conn)

    // getBlocklist
    const listPromise = blocking.getBlocklist()
    const listId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<blocklist xmlns="urn:xmpp:blocking"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${listId}"><blocklist xmlns="urn:xmpp:blocking"><item jid="romeo@montague.net"/><item jid="spam.example"/></blocklist></iq>`
    )
    const list = await listPromise
    expect(list).toEqual(["romeo@montague.net", "spam.example"])
    expect(blocking.isBlocked("romeo@montague.net")).toBe(true)

    // block
    const blockPromise = blocking.block(["troll@example.org"])
    const blockId = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<block xmlns="urn:xmpp:blocking"><item jid="troll@example.org"/></block>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${blockId}"/>`)
    await blockPromise
    expect(blocking.isBlocked("troll@example.org")).toBe(true)

    // unblock specific JID
    const unblockOnePromise = blocking.unblock(["romeo@montague.net"])
    const unblockOneId = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('<unblock xmlns="urn:xmpp:blocking"><item jid="romeo@montague.net"/></unblock>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${unblockOneId}"/>`)
    await unblockOnePromise
    expect(blocking.isBlocked("romeo@montague.net")).toBe(false)
    expect(blocking.getCachedBlocklist()).toEqual(["spam.example", "troll@example.org"])

    // unblock all
    const unblockAllPromise = blocking.unblock()
    const unblockAllId = parseXml(ws.sent[3]).getAttribute("id")
    expect(ws.sent[3]).toContain('<unblock xmlns="urn:xmpp:blocking"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${unblockAllId}"/>`)
    await unblockAllPromise
    expect(blocking.getCachedBlocklist()).toEqual([])

    blocking.dispose()
  })

  it("handles server block/unblock pushes, emits events, and rejects unauthorized push senders", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const onChange = vi.fn()
    const blocking = new BlockingPlugin(conn, { onBlocklistChange: onChange })

    // Spoofed push from external JID -> rejected with forbidden error
    ws.receive(
      '<iq xmlns="jabber:client" type="set" from="mallory@evil.example" to="alice@example.com/web" id="push-bad"><block xmlns="urn:xmpp:blocking"><item jid="bob@example.com"/></block></iq>'
    )
    await Promise.resolve()
    expect(onChange).not.toHaveBeenCalled()
    expect(blocking.getCachedBlocklist()).toEqual([])
    expect(ws.sent[0]).toContain('type="error"')
    expect(ws.sent[0]).toContain("<forbidden")

    // Valid block push from own bare JID
    ws.receive(
      '<iq xmlns="jabber:client" type="set" from="alice@example.com" to="alice@example.com/web" id="push-1"><block xmlns="urn:xmpp:blocking"><item jid="spam1@example.org"/><item jid="spam2@example.org"/></block></iq>'
    )
    await Promise.resolve()
    expect(ws.sent[1]).toContain('type="result"')
    expect(ws.sent[1]).toContain('id="push-1"')
    expect(onChange).toHaveBeenLastCalledWith({
      action: "block",
      jids: ["spam1@example.org", "spam2@example.org"],
      blocklist: ["spam1@example.org", "spam2@example.org"],
    })

    // Valid unblock push with omitted from
    ws.receive(
      '<iq xmlns="jabber:client" type="set" to="alice@example.com/web" id="push-2"><unblock xmlns="urn:xmpp:blocking"><item jid="spam1@example.org"/></unblock></iq>'
    )
    await Promise.resolve()
    expect(onChange).toHaveBeenLastCalledWith({
      action: "unblock",
      jids: ["spam1@example.org"],
      blocklist: ["spam2@example.org"],
    })

    // Valid unblock-all push
    ws.receive(
      '<iq xmlns="jabber:client" type="set" from="alice@example.com" to="alice@example.com/web" id="push-3"><unblock xmlns="urn:xmpp:blocking"/></iq>'
    )
    await Promise.resolve()
    expect(onChange).toHaveBeenLastCalledWith({
      action: "unblock-all",
      jids: ["spam2@example.org"],
      blocklist: [],
    })

    blocking.dispose()
  })
})
