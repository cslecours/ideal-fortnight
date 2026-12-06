import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import type { XMPPConnection } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { MessageArchiveManagementPlugin } from "./MessageArchiveManagementPlugin"

function createMockConnection(jid = "alice@example.com/web") {
  let sentStanza: XmlElement | undefined
  let mapperFn: ((e: Element) => unknown) | undefined
  let resolveFn: ((v: unknown) => void) | undefined
  let rejectFn: ((err: unknown) => void) | undefined

  const connection = {
    jid,
    sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T | null) {
      sentStanza = stanza
      mapperFn = mapper
      return new Promise<T>((resolve, reject) => {
        resolveFn = resolve as (v: unknown) => void
        rejectFn = reject
      })
    },
  }

  const emitIncoming = (xml: string) => {
    const el = parseXml(xml)
    if (!mapperFn) return
    try {
      const mapped = mapperFn(el)
      if (mapped !== null && mapped !== undefined) {
        const resolve = resolveFn
        mapperFn = undefined
        resolveFn = undefined
        rejectFn = undefined
        resolve?.(mapped)
      }
    } catch (err) {
      const reject = rejectFn
      mapperFn = undefined
      resolveFn = undefined
      rejectFn = undefined
      reject?.(err)
    }
  }

  return {
    connection: connection as unknown as XMPPConnection,
    getSentXml: () => (sentStanza ? render(sentStanza) : ""),
    getSentStanza: () => sentStanza,
    emitIncoming,
  }
}

describe("MessageArchiveManagementPlugin", () => {
  it("sends generated queryid when omitted, omits <max> when undefined, and collects matching results", async () => {
    const { connection, getSentXml, getSentStanza, emitIncoming } = createMockConnection()
    const mam = new MessageArchiveManagementPlugin(connection)

    const promise = mam.query({ jid: "room@conference.example.com" })
    const sentXml = getSentXml()
    const sent = parseXml(sentXml)
    const iqId = sent.getAttribute("id")
    const queryEl = sent.getElementsByTagName("query").item(0)
    const queryid = queryEl?.getAttribute("queryid")

    expect(getSentStanza()).toBeDefined()
    expect(queryid).toBeTruthy()
    expect(sent.getElementsByTagName("max").length).toBe(0)
    expect(sent.getElementsByTagName("before").length).toBe(1)

    // Non-matching queryid should be ignored
    emitIncoming(
      `<message xmlns="jabber:client" from="room@conference.example.com"><result xmlns="urn:xmpp:mam:2" queryid="other" id="msg-0"/></message>`
    )
    emitIncoming(
      `<message xmlns="jabber:client" from="room@conference.example.com"><result xmlns="urn:xmpp:mam:2" queryid="${queryid}" id="msg-1"/></message>`
    )
    emitIncoming(
      `<message xmlns="jabber:client" from="room@conference.example.com"><result xmlns="urn:xmpp:mam:2" queryid="${queryid}" id="msg-2"/></message>`
    )
    emitIncoming(
      `<iq xmlns="jabber:client" type="result" from="room@conference.example.com" id="${iqId}"><fin xmlns="urn:xmpp:mam:2"><set xmlns="http://jabber.org/protocol/rsm"><first>msg-1</first><last>msg-2</last><count>10</count></set></fin></iq>`
    )

    const res = await promise
    expect(res.results).toHaveLength(2)
    expect(res.hasNextPage).toBe(true)
    expect(res.set).toEqual({ count: 10, first: "msg-1", last: "msg-2" })

    const next = res.nextPageParams()
    expect(next).toMatchObject({ jid: "room@conference.example.com", after: "msg-2" })

    const prev = res.previousPageParams()
    expect(prev).toMatchObject({ jid: "room@conference.example.com", before: "msg-1" })
  })

  it("matches own-archive IQ result when server omits 'from' attribute and handles complete archive", async () => {
    const { connection, getSentXml, emitIncoming } = createMockConnection("alice@example.com/web")
    const mam = new MessageArchiveManagementPlugin(connection)

    const promise = mam.query({ jid: "alice@example.com", max: 20 })
    const sent = parseXml(getSentXml())
    const iqId = sent.getAttribute("id")
    const queryid = sent.getElementsByTagName("query").item(0)?.getAttribute("queryid")

    expect(sent.getElementsByTagName("max").item(0)?.textContent).toBe("20")

    emitIncoming(`<message xmlns="jabber:client"><result xmlns="urn:xmpp:mam:2" queryid="${queryid}" id="r-1"/></message>`)
    emitIncoming(
      `<iq xmlns="jabber:client" type="result" id="${iqId}"><fin xmlns="urn:xmpp:mam:2" complete="true"><set xmlns="http://jabber.org/protocol/rsm"/></fin></iq>`
    )

    const res = await promise
    expect(res.results).toHaveLength(1)
    expect(res.fin.complete).toBe(true)
    expect(res.set).toEqual({ count: undefined, first: undefined, last: undefined })
    expect(res.hasNextPage).toBe(false)
    expect(res.nextPageParams()).toBe(false)
    expect(res.previousPageParams()).toBe(false)
  })

  it("falls back to <result id> attribute when RSM <first>/<last> are omitted", async () => {
    const { connection, getSentXml, emitIncoming } = createMockConnection()
    const mam = new MessageArchiveManagementPlugin(connection)

    const promise = mam.query({ jid: "room@conference.example.com", max: 5 })
    const sent = parseXml(getSentXml())
    const iqId = sent.getAttribute("id")
    const queryid = sent.getElementsByTagName("query").item(0)?.getAttribute("queryid")

    emitIncoming(
      `<message xmlns="jabber:client" from="room@conference.example.com"><result xmlns="urn:xmpp:mam:2" queryid="${queryid}" id="first-id"/></message>`
    )
    emitIncoming(
      `<message xmlns="jabber:client" from="room@conference.example.com"><result xmlns="urn:xmpp:mam:2" queryid="${queryid}" id="last-id"/></message>`
    )
    emitIncoming(
      `<iq xmlns="jabber:client" type="result" from="room@conference.example.com" id="${iqId}"><fin xmlns="urn:xmpp:mam:2"><set xmlns="http://jabber.org/protocol/rsm"/></fin></iq>`
    )

    const res = await promise
    expect(res.previousPageParams()).toMatchObject({ before: "first-id", max: 5 })
    expect(res.nextPageParams()).toMatchObject({ after: "last-id", max: 5 })
  })

  it("rejects with StanzaError on MAM IQ error", async () => {
    const { connection, getSentXml, emitIncoming } = createMockConnection()
    const mam = new MessageArchiveManagementPlugin(connection)

    const promise = mam.query({ jid: "room@conference.example.com" })
    const iqId = parseXml(getSentXml()).getAttribute("id")

    emitIncoming(
      `<iq xmlns="jabber:client" type="error" from="room@conference.example.com" id="${iqId}"><error type="cancel"><item-not-found xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></error></iq>`
    )

    await expect(promise).rejects.toBeInstanceOf(StanzaError)
  })

  it("builds XEP-0004 filter forms, supports <flip-page/>, preserves filters on pagination, and unwraps typed messages", async () => {
    const { connection, getSentXml, emitIncoming } = createMockConnection("alice@example.com/web")
    const mam = new MessageArchiveManagementPlugin(connection)

    const start = new Date("2026-05-01T00:00:00.000Z")
    const promise = mam.query({
      with: "bob@example.com",
      start,
      end: "2026-05-02T00:00:00.000Z",
      flipPage: true,
      max: 10,
    })

    const sent = parseXml(getSentXml())
    const iqId = sent.getAttribute("id")
    const queryEl = sent.getElementsByTagName("query").item(0)
    const queryid = queryEl?.getAttribute("queryid")

    // Verify XEP-0004 submit form & flip-page
    const formEl = sent.getElementsByTagName("x").item(0)
    expect(formEl?.getAttribute("xmlns")).toBe("jabber:x:data")
    expect(formEl?.getAttribute("type")).toBe("submit")
    const fields = Array.from(sent.getElementsByTagName("field")).map((f) => [
      f.getAttribute("var"),
      f.getElementsByTagName("value").item(0)?.textContent,
    ])
    expect(fields).toContainEqual(["FORM_TYPE", "urn:xmpp:mam:2"])
    expect(fields).toContainEqual(["with", "bob@example.com"])
    expect(fields).toContainEqual(["start", "2026-05-01T00:00:00.000Z"])
    expect(fields).toContainEqual(["end", "2026-05-02T00:00:00.000Z"])
    expect(sent.getElementsByTagName("flip-page").length).toBe(1)

    emitIncoming(
      `<message xmlns="jabber:client" to="alice@example.com/web">
        <result xmlns="urn:xmpp:mam:2" queryid="${queryid}" id="arc-42">
          <forwarded xmlns="urn:xmpp:forward:0">
            <delay xmlns="urn:xmpp:delay" stamp="2026-05-01T12:00:00.000Z"/>
            <message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com" id="m-42" type="chat"><body>Archived hello</body></message>
          </forwarded>
        </result>
      </message>`
    )
    emitIncoming(
      `<iq xmlns="jabber:client" type="result" id="${iqId}"><fin xmlns="urn:xmpp:mam:2"><set xmlns="http://jabber.org/protocol/rsm"><first>arc-42</first><last>arc-42</last></set></fin></iq>`
    )

    const res = await promise
    expect(res.messages).toHaveLength(1)
    expect(res.messages[0]).toMatchObject({
      archiveId: "arc-42",
      queryId: queryid,
      from: "bob@example.com/phone",
      to: "alice@example.com",
      id: "m-42",
      type: "chat",
      body: "Archived hello",
    })
    expect(res.messages[0].delay?.stamp.toISOString()).toBe("2026-05-01T12:00:00.000Z")

    // Pagination params preserve filter fields
    expect(res.previousPageParams()).toMatchObject({
      with: "bob@example.com",
      start,
      end: "2026-05-02T00:00:00.000Z",
      flipPage: true,
      max: 10,
      before: "arc-42",
    })
  })
})
