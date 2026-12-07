import { describe, expect, it } from "vitest"
import { FakeWebsocket } from "../../../test/FakeWebsocket.js"
import type { Websocket } from "../../websocket/websocket.js"
import { parseXml } from "../../xml/parseXml.js"
import { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { buildSubmitForm } from "../extensions/dataForms.js"
import { Namespaces } from "../namespaces.js"
import { XMPPConnection } from "../XMPPConnection.js"
import { AdHocCommandsPlugin } from "./AdHocCommandsPlugin.js"

describe("AdHocCommandsPlugin (XEP-0050)", () => {
  it("lists commands and executes a multi-stage command session with Data Forms and notes", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const disco = new DiscoPlugin(conn, { attachCapsToPresence: false })
    const commands = new AdHocCommandsPlugin(conn, { disco })

    await disco.ready
    expect(disco.getOwnCapabilities().features).toContain(Namespaces.COMMANDS)

    // listCommands
    const listPromise = commands.listCommands("example.com")
    const listId = parseXml(ws.sent[0]).getAttribute("id")
    expect(ws.sent[0]).toContain('<query xmlns="http://jabber.org/protocol/disco#items" node="http://jabber.org/protocol/commands"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="example.com" id="${listId}">
        <query xmlns="http://jabber.org/protocol/disco#items" node="http://jabber.org/protocol/commands">
          <item jid="example.com" node="config" name="Configure Service"/>
        </query>
      </iq>`
    )
    expect(await listPromise).toEqual([{ jid: "example.com", node: "config", name: "Configure Service" }])

    // Stage 1: executeCommand -> executing with form & allowed actions
    const stage1Promise = commands.executeCommand("example.com", "config")
    const stage1Id = parseXml(ws.sent[1]).getAttribute("id")
    expect(ws.sent[1]).toContain('<command xmlns="http://jabber.org/protocol/commands" node="config" action="execute"/>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="example.com" id="${stage1Id}">
        <command xmlns="http://jabber.org/protocol/commands" sessionid="sess-1" node="config" status="executing">
          <actions execute="complete"><complete/></actions>
          <x xmlns="jabber:x:data" type="form">
            <title>Configure Service</title>
            <field var="botname" type="text-single"><value>Helper</value></field>
          </x>
        </command>
      </iq>`
    )
    const stage1 = await stage1Promise
    expect(stage1.sessionId).toBe("sess-1")
    expect(stage1.status).toBe("executing")
    expect(stage1.actions).toEqual({ execute: "complete", allowed: ["complete"] })
    expect(stage1.forms[0]?.title).toBe("Configure Service")

    // Stage 2: completeCommand with submitted Data Form
    const stage2Promise = commands.completeCommand("example.com", stage1, buildSubmitForm("urn:example:cfg", { botname: "Nova" }))
    const stage2Id = parseXml(ws.sent[2]).getAttribute("id")
    expect(ws.sent[2]).toContain('sessionid="sess-1"')
    expect(ws.sent[2]).toContain('action="complete"')
    expect(ws.sent[2]).toContain('<field var="botname"><value>Nova</value></field>')
    ws.receive(
      `<iq xmlns="jabber:client" type="result" from="example.com" id="${stage2Id}">
        <command xmlns="http://jabber.org/protocol/commands" sessionid="sess-1" node="config" status="completed">
          <note type="info">Configuration saved.</note>
        </command>
      </iq>`
    )
    const stage2 = await stage2Promise
    expect(stage2.status).toBe("completed")
    expect(stage2.notes).toEqual([{ type: "info", text: "Configuration saved." }])

    commands.dispose()
    disco.dispose()
  })

  it("handles inbound command requests via registerCommand and returns item-not-found for unknown nodes", async () => {
    const ws = new FakeWebsocket()
    const conn = new XMPPConnection(ws as unknown as Websocket)
    const commands = new AdHocCommandsPlugin(conn)

    commands.registerCommand("ping-stat", "Ping Status", (req) => ({
      sessionId: req.sessionId ?? "local-1",
      status: "completed",
      notes: [{ type: "info", text: `Handled ${req.action} from ${req.from}` }],
    }))

    // Known command
    ws.receive(
      `<iq xmlns="jabber:client" type="set" from="admin@example.com/cli" id="cmd-1">
        <command xmlns="http://jabber.org/protocol/commands" node="ping-stat" action="execute"/>
      </iq>`
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(ws.sent[0]).toContain('type="result"')
    expect(ws.sent[0]).toContain('id="cmd-1"')
    expect(ws.sent[0]).toContain('status="completed"')
    expect(ws.sent[0]).toContain("Handled execute from admin@example.com/cli")

    // Unknown command -> item-not-found StanzaError
    ws.receive(
      `<iq xmlns="jabber:client" type="set" from="admin@example.com/cli" id="cmd-2">
        <command xmlns="http://jabber.org/protocol/commands" node="does-not-exist" action="execute"/>
      </iq>`
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(ws.sent[1]).toContain('type="error"')
    expect(ws.sent[1]).toContain("<item-not-found")

    commands.dispose()
  })
})
