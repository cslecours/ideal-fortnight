import { describe, expect, it, vi } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket.js"
import type { Websocket } from "../../websocket/websocket.js"
import { parseXml } from "../../xml/parseXml.js"
import { render } from "../../xml/render.js"
import { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { XMPPConnection } from "../XMPPConnection.js"
import { disablePushElement, enablePushElement, PushNotificationsPlugin, parsePushNotification } from "./PushNotificationsPlugin.js"

describe("PushNotificationsPlugin (XEP-0357)", () => {
  it("builds <enable/> (with and without publish-options), <disable/>, and parses <notification/> summaries", () => {
    expect(render(enablePushElement("push.example.com", "node-1"))).toBe(
      '<enable xmlns="urn:xmpp:push:0" jid="push.example.com" node="node-1"/>'
    )

    const withOpts = render(
      enablePushElement("push.example.com", "node-1", {
        secret: "s3cr3t",
        device_id: "tok-123",
      })
    )
    expect(withOpts).toContain('<enable xmlns="urn:xmpp:push:0" jid="push.example.com" node="node-1">')
    expect(withOpts).toContain('<x xmlns="jabber:x:data" type="submit">')
    expect(withOpts).toContain(
      '<field var="FORM_TYPE" type="hidden"><value>http://jabber.org/protocol/pubsub#publish-options</value></field>'
    )
    expect(withOpts).toContain('<field var="secret"><value>s3cr3t</value></field>')
    expect(withOpts).toContain('<field var="device_id"><value>tok-123</value></field>')

    expect(render(disablePushElement("push.example.com", "node-1"))).toBe(
      '<disable xmlns="urn:xmpp:push:0" jid="push.example.com" node="node-1"/>'
    )
    expect(render(disablePushElement("push.example.com"))).toBe('<disable xmlns="urn:xmpp:push:0" jid="push.example.com"/>')

    const summary = parsePushNotification(
      parseXml(
        `<notification xmlns="urn:xmpp:push:0">
          <x xmlns="jabber:x:data" type="form">
            <field var="FORM_TYPE"><value>urn:xmpp:push:summary</value></field>
            <field var="message-count"><value>3</value></field>
            <field var="pending-subscription-count"><value>1</value></field>
            <field var="last-message-sender"><value>bob@example.com</value></field>
            <field var="last-message-body"><value>Hey there!</value></field>
          </x>
        </notification>`
      )
    )
    expect(summary).toEqual({
      messageCount: 3,
      pendingSubscriptionCount: 1,
      lastMessageSender: "bob@example.com",
      lastMessageBody: "Hey there!",
    })
  })

  it("checks server support via disco#info on own bare JID, enables, and disables push notifications", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.jid = "alice@example.com/web"
    conn.context = { domain: "example.com" }
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const onEnabledChange = vi.fn()
    const push = new PushNotificationsPlugin(conn, { disco, onEnabledChange })

    // isSupported queries bare JID via disco#info (XEP-0357 §4)
    const supportPromise = push.isSupported()
    const discoReq = parseXml(ws.sent[0])
    expect(discoReq.getAttribute("to")).toBe("alice@example.com")
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="alice@example.com" id="${discoReq.getAttribute("id")}">
        <query xmlns="http://jabber.org/protocol/disco#info">
          <feature var="urn:xmpp:push:0"/>
        </query>
      </iq>`
    )
    expect(await supportPromise).toBe(true)

    // enable with publish-options
    const enablePromise = push.enable("push.example.com", "dev-node-42", { secret: "topsecret" })
    const enableReq = parseXml(ws.sent[1])
    expect(enableReq.getAttribute("type")).toBe("set")
    expect(ws.sent[1]).toContain('<enable xmlns="urn:xmpp:push:0" jid="push.example.com" node="dev-node-42">')
    expect(ws.sent[1]).toContain('<field var="secret"><value>topsecret</value></field>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${enableReq.getAttribute("id")}"/>`)
    await enablePromise

    expect(push.isEnabled).toBe(true)
    expect(push.activeRegistration).toEqual({
      jid: "push.example.com",
      node: "dev-node-42",
      publishOptions: { secret: "topsecret" },
    })
    expect(onEnabledChange).toHaveBeenLastCalledWith(true)

    // disable with no args disables the active registration
    const disablePromise = push.disable()
    const disableReq = parseXml(ws.sent[2])
    expect(ws.sent[2]).toContain('<disable xmlns="urn:xmpp:push:0" jid="push.example.com" node="dev-node-42"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${disableReq.getAttribute("id")}"/>`)
    await disablePromise

    expect(push.isEnabled).toBe(false)
    expect(push.activeRegistration).toBeUndefined()
    expect(onEnabledChange).toHaveBeenLastCalledWith(false)

    // disable(jid) without node disables all nodes on that service
    const disableAllPromise = push.disable("push.example.com")
    const disableAllReq = parseXml(ws.sent[3])
    expect(ws.sent[3]).toContain('<disable xmlns="urn:xmpp:push:0" jid="push.example.com"/>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${disableAllReq.getAttribute("id")}"/>`)
    await disableAllPromise

    push.dispose()
    disco.dispose()
  })
})
