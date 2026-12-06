import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { createElement } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { Namespaces } from "../namespaces"
import { XMPPConnection } from "../XMPPConnection"
import { PubSubPlugin, parsePubSubEvents } from "./PubSubPlugin"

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

describe("PubSubPlugin (XEP-0060 / XEP-0163)", () => {
  it("publishes items with XEP-0004 publish-options and parses returned item ID", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)

    const payload = createElement("nick", { xmlns: Namespaces.NICK }, "Alice")
    const promise = pubsub.publish(Namespaces.NICK, "current", payload, {
      "pubsub#access_model": "presence",
      "pubsub#persist_items": true,
      "pubsub#max_items": "1",
    })

    const sent = ws.sent[0]
    const iq = parseXml(sent)
    expect(iq.getAttribute("type")).toBe("set")
    expect(iq.getAttribute("to")).toBeNull() // PEP omits 'to'
    expect(sent).toContain(
      '<publish node="http://jabber.org/protocol/nick"><item id="current"><nick xmlns="http://jabber.org/protocol/nick">Alice</nick></item></publish>'
    )
    expect(sent).toContain("<publish-options>")
    expect(sent).toContain("http://jabber.org/protocol/pubsub#publish-options")
    expect(sent).toContain('<field var="pubsub#access_model"><value>presence</value></field>')
    expect(sent).toContain('<field var="pubsub#persist_items"><value>1</value></field>')

    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${iq.getAttribute("id")}"><pubsub xmlns="http://jabber.org/protocol/pubsub"><publish node="${Namespaces.NICK}"><item id="current"/></publish></pubsub></iq>`
    )
    expect(await promise).toBe("current")

    pubsub.dispose()
  })

  it("retrieves items, retracts items, deletes nodes, creates nodes, and manages subscriptions", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    const pubsub = new PubSubPlugin(conn)

    // getItems with itemIds and maxItems
    const itemsPromise = pubsub.getItems("urn:example:news", { itemIds: ["item-1"], maxItems: 5, to: "pubsub.example.com" })
    const getItemsIq = parseXml(ws.sent[0])
    expect(getItemsIq.getAttribute("to")).toBe("pubsub.example.com")
    expect(ws.sent[0]).toContain('<items node="urn:example:news" max_items="5"><item id="item-1"/></items>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${getItemsIq.getAttribute("id")}"><pubsub xmlns="http://jabber.org/protocol/pubsub"><items node="urn:example:news"><item id="item-1"><entry xmlns="http://www.w3.org/2005/Atom">Hello</entry></item></items></pubsub></iq>`
    )
    const items = await itemsPromise
    expect(items).toHaveLength(1)
    expect(items[0].id).toBe("item-1")
    expect(items[0].payload?.tagName).toBe("entry")
    expect(items[0].payload?.textContent).toBe("Hello")

    // retractItem
    const retractPromise = pubsub.retractItem("urn:example:news", "item-1", true, "pubsub.example.com")
    const retractId = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<retract node="urn:example:news" notify="true"><item id="item-1"/></retract>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${retractId}"/>`)
    await retractPromise

    // deleteNode uses pubsub#owner
    const deletePromise = pubsub.deleteNode("urn:example:news", "pubsub.example.com")
    const deleteId = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('<pubsub xmlns="http://jabber.org/protocol/pubsub#owner"><delete node="urn:example:news"/></pubsub>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${deleteId}"/>`)
    await deletePromise

    // createNode with config
    const createPromise = pubsub.createNode("urn:example:blog", { "pubsub#access_model": "open" }, "pubsub.example.com")
    const createId = parseXml(ws.sent[3]).getAttribute("id")
    expect(ws.sent[3]).toContain('<create node="urn:example:blog"/>')
    expect(ws.sent[3]).toContain("http://jabber.org/protocol/pubsub#node_config")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${createId}"/>`)
    expect(await createPromise).toBe("urn:example:blog")

    // subscribe
    const subPromise = pubsub.subscribe("urn:example:blog", "pubsub.example.com")
    const subId = parseXml(ws.sent[4]).getAttribute("id")
    expect(ws.sent[4]).toContain('<subscribe node="urn:example:blog" jid="alice@example.com"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" id="${subId}"><pubsub xmlns="http://jabber.org/protocol/pubsub"><subscription node="urn:example:blog" jid="alice@example.com" subid="sub-42" subscription="subscribed"/></pubsub></iq>`
    )
    expect(await subPromise).toBe("sub-42")

    // unsubscribe
    const unsubPromise = pubsub.unsubscribe("urn:example:blog", "pubsub.example.com", { subid: "sub-42" })
    const unsubId = parseXml(ws.sent[5]).getAttribute("id")
    expect(ws.sent[5]).toContain('<unsubscribe node="urn:example:blog" jid="alice@example.com" subid="sub-42"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${unsubId}"/>`)
    await unsubPromise

    pubsub.dispose()
  })

  it("parses and dispatches inbound pubsub#event items, retract, purge, and delete notifications", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const pubsub = new PubSubPlugin(conn, { disco })

    await pubsub.registerNotifyFeature("urn:xmpp:bookmarks:1")
    expect(disco.getOwnCapabilities().features).toContain("urn:xmpp:bookmarks:1+notify")

    const onBookmarkEvent = vi.fn()
    const onAny = vi.fn()
    pubsub.onEvent("urn:xmpp:bookmarks:1", onBookmarkEvent)
    pubsub.onAnyEvent(onAny)

    // Items + retract event
    ws.receive(
      '<message xmlns="jabber:client" from="alice@example.com" to="alice@example.com/web"><event xmlns="http://jabber.org/protocol/pubsub#event"><items node="urn:xmpp:bookmarks:1"><item id="room@conf.example"><conference xmlns="urn:xmpp:bookmarks:1" autojoin="true"/></item><retract id="old@conf.example"/></items></event></message>'
    )
    expect(onBookmarkEvent).toHaveBeenCalledTimes(2)
    expect(onBookmarkEvent.mock.calls[0][0].type).toBe("items")
    expect(onBookmarkEvent.mock.calls[0][0].items?.[0].id).toBe("room@conf.example")
    expect(onBookmarkEvent.mock.calls[1][0].type).toBe("retract")
    expect(onBookmarkEvent.mock.calls[1][0].retractedIds).toEqual(["old@conf.example"])

    // Purge event
    const purgeEvents = parsePubSubEvents(
      parseXml(
        '<message xmlns="jabber:client" from="pubsub.example.com"><event xmlns="http://jabber.org/protocol/pubsub#event"><purge node="urn:example:news"/></event></message>'
      )
    )
    expect(purgeEvents).toHaveLength(1)
    expect(purgeEvents[0].type).toBe("purge")
    expect(purgeEvents[0].node).toBe("urn:example:news")

    // Delete event with redirect
    ws.receive(
      '<message xmlns="jabber:client" from="pubsub.example.com"><event xmlns="http://jabber.org/protocol/pubsub#event"><delete node="urn:example:old"><redirect uri="xmpp:pubsub.example.com?;node=new"/></delete></event></message>'
    )
    expect(onAny).toHaveBeenCalledTimes(3)
    expect(onAny.mock.calls[2][0].type).toBe("delete")
    expect(onAny.mock.calls[2][0].redirectUri).toBe("xmpp:pubsub.example.com?;node=new")

    pubsub.dispose()
    await disco.ready
    expect(disco.getOwnCapabilities().features).not.toContain("urn:xmpp:bookmarks:1+notify")
    disco.dispose()
  })
})
