import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { PubSubPlugin } from "../plugins/PubSubPlugin"
import { XMPPConnection } from "../XMPPConnection"
import { BookmarksPlugin, buildBookmarkConference } from "./BookmarksPlugin"
import { MucPlugin } from "./MucPlugin"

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

describe("BookmarksPlugin (XEP-0402)", () => {
  it("builds conference XML and registers urn:xmpp:bookmarks:1+notify in DiscoPlugin", async () => {
    const el = buildBookmarkConference({
      jid: "dev@conference.example.com",
      name: "Dev Room",
      autojoin: true,
      nick: "alice",
      password: "secret",
    })
    expect(render(el)).toBe(
      '<conference xmlns="urn:xmpp:bookmarks:1" name="Dev Room" autojoin="true"><nick>alice</nick><password>secret</password></conference>'
    )

    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const pubsub = new PubSubPlugin(conn, { disco })
    const bookmarks = new BookmarksPlugin(pubsub)

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(`${Namespaces.BOOKMARKS_NATIVE}+notify`)

    bookmarks.dispose()
    pubsub.dispose()
    disco.dispose()
  })

  it("gets, sets (with publish-options), and removes bookmarks over PEP", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)
    const bookmarks = new BookmarksPlugin(pubsub)

    // getBookmarks
    const getPromise = bookmarks.getBookmarks()
    const getId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<items node="urn:xmpp:bookmarks:1"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${getId}"><pubsub xmlns="http://jabber.org/protocol/pubsub"><items node="urn:xmpp:bookmarks:1"><item id="dev@conference.example.com"><conference xmlns="urn:xmpp:bookmarks:1" name="Dev" autojoin="true"><nick>alice</nick></conference></item></items></pubsub></iq>`
    )
    const list = await getPromise
    expect(list).toEqual([{ jid: "dev@conference.example.com", name: "Dev", autojoin: true, nick: "alice" }])

    // setBookmark includes XEP-0402 publish-options
    const setPromise = bookmarks.setBookmark({
      jid: "ops@conference.example.com",
      name: "Ops",
      autojoin: false,
      nick: "alice-ops",
    })
    const setId = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<publish node="urn:xmpp:bookmarks:1"><item id="ops@conference.example.com">')
    expect(ws.sent[1]).toContain('<field var="pubsub#access_model"><value>whitelist</value></field>')
    expect(ws.sent[1]).toContain('<field var="pubsub#persist_items"><value>1</value></field>')
    expect(ws.sent[1]).toContain('<field var="pubsub#max_items"><value>max</value></field>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${setId}"/>`)
    await setPromise
    expect(bookmarks.getCachedBookmarks()).toHaveLength(2)

    // removeBookmark retracts the item
    const rmPromise = bookmarks.removeBookmark("ops@conference.example.com")
    const rmId = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('<retract node="urn:xmpp:bookmarks:1" notify="true"><item id="ops@conference.example.com"/></retract>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${rmId}"/>`)
    await rmPromise
    expect(bookmarks.getCachedBookmarks()).toHaveLength(1)

    bookmarks.dispose()
    pubsub.dispose()
  })

  it("handles PEP bookmark pushes, rejects spoofed senders, and auto-joins rooms via MucPlugin", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)
    const muc = new MucPlugin(conn)
    const onChange = vi.fn()
    const bookmarks = new BookmarksPlugin(pubsub, { muc, onBookmarksChange: onChange })

    // Spoofed push from external JID is ignored
    ws.receive(
      '<message xmlns="jabber:client" from="mallory@evil.example" to="alice@example.com/web"><event xmlns="http://jabber.org/protocol/pubsub#event"><items node="urn:xmpp:bookmarks:1"><item id="trap@conf.evil"><conference xmlns="urn:xmpp:bookmarks:1" autojoin="true"/></item></items></event></message>'
    )
    expect(onChange).not.toHaveBeenCalled()

    // Legitimate push from own bare JID
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web"><event xmlns="http://jabber.org/protocol/pubsub#event"><items node="urn:xmpp:bookmarks:1"><item id="dev@conference.example.com"><conference xmlns="urn:xmpp:bookmarks:1" name="Dev" autojoin="true"><nick>alice</nick><password>p4ss</password></conference></item><item id="lounge@conference.example.com"><conference xmlns="urn:xmpp:bookmarks:1" name="Lounge" autojoin="false"/></item></items></event></message>'
    )
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][0].updated).toHaveLength(2)

    // Auto-join only rooms with autojoin=true
    const joinPromise = bookmarks.joinAutojoinRooms()
    expect(ws.sent).toHaveLength(1)
    expect(ws.sent[0]).toContain('to="dev@conference.example.com/alice"')
    expect(ws.sent[0]).toContain("<password>p4ss</password>")

    // Simulate self-presence echo from MUC
    ws.receive(
      '<presence xmlns="jabber:client" from="dev@conference.example.com/alice" to="alice@example.com/web"><x xmlns="http://jabber.org/protocol/muc#user"><item affiliation="member" role="participant"/><status code="110"/></x></presence>'
    )
    const joined = await joinPromise
    expect(joined).toHaveLength(1)
    expect(joined[0].jid).toBe("dev@conference.example.com")

    // Retract event removes bookmark
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web"><event xmlns="http://jabber.org/protocol/pubsub#event"><items node="urn:xmpp:bookmarks:1"><retract id="lounge@conference.example.com"/></items></event></message>'
    )
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange.mock.calls[1][0].removed).toEqual(["lounge@conference.example.com"])
    expect(bookmarks.getCachedBookmarks().map((b) => b.jid)).toEqual(["dev@conference.example.com"])

    bookmarks.dispose()
    muc.dispose()
    pubsub.dispose()
  })
})
