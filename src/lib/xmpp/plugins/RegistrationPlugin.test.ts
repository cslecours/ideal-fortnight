import { describe, expect, it } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket.js"
import type { Websocket } from "../../websocket/websocket.js"
import { parseXml } from "../../xml/parseXml.js"
import { XMPPConnection } from "../XMPPConnection.js"
import { RegistrationPlugin } from "./RegistrationPlugin.js"

describe("RegistrationPlugin (XEP-0077)", () => {
  it("queries registration requirements including legacy fields, DataForm, and OOB URL", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.context = { domain: "example.com" }
    const reg = new RegistrationPlugin(conn)

    const reqPromise = reg.getRegistrationInfo("example.com")
    const reqId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<query xmlns="jabber:iq:register"/>')

    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="example.com" id="${reqId}">
        <query xmlns="jabber:iq:register">
          <instructions>Choose a username and password</instructions>
          <username/>
          <password/>
          <email>existing@example.com</email>
          <x xmlns="jabber:x:oob"><url>https://example.com/register</url></x>
        </query>
      </iq>`
    )

    const info = await reqPromise
    expect(info).toEqual({
      registered: false,
      instructions: "Choose a username and password",
      fields: ["username", "password", "email"],
      values: { email: "existing@example.com" },
      oobUrl: "https://example.com/register",
    })

    reg.dispose()
  })

  it("registers accounts (legacy & DataForm), changes passwords, and unregisters via <remove/>", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    conn.context = { domain: "example.com" }
    const reg = new RegistrationPlugin(conn)

    // Legacy register
    const r1 = reg.register({ username: "alice", password: "secret", email: "alice@example.com" }, "example.com")
    const r1Id = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain("<username>alice</username><password>secret</password><email>alice@example.com</email>")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${r1Id}"/>`)
    await r1

    // DataForm register
    const r2 = reg.registerWithForm({ username: "bob", password: "p4ss" }, "example.com")
    const r2Id = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<field var="FORM_TYPE" type="hidden"><value>jabber:iq:register</value></field>')
    expect(ws.sent[1]).toContain('<field var="username"><value>bob</value></field>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${r2Id}"/>`)
    await r2

    // Change password
    const pw = reg.changePassword("alice", "new-secret")
    const pwId = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('to="example.com"')
    expect(ws.sent[2]).toContain("<username>alice</username><password>new-secret</password>")
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${pwId}"/>`)
    await pw

    // Unregister
    const rm = reg.unregister("example.com")
    const rmId = parseXml(ws.sent[3]).getAttribute("id")
    expect(ws.sent[3]).toContain('<query xmlns="jabber:iq:register"><remove/></query>')
    ws.receive(`<iq xmlns="jabber:client" type="result" id="${rmId}"/>`)
    await rm

    reg.dispose()
  })
})
