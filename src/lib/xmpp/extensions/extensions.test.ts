import { describe, expect, it } from "vitest"
import { createElement } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { buildDataForm, buildSubmitForm, getFieldValue, getFieldValues, parseDataForm, parseDataForms } from "./dataForms"
import { buildDelay, parseDelay } from "./delay"
import { buildForwarded, parseForwarded } from "./forwarding"
import { buildRsmSet, parseRsmSet } from "./rsm"

describe("XEP-0004 Data Forms", () => {
  it("builds and parses a submit form with FORM_TYPE, strings, booleans, and multi-values", () => {
    const el = buildSubmitForm("urn:xmpp:mam:2", {
      with: "juliet@capulet.lit",
      start: "2026-01-01T00:00:00Z",
      persistent: true,
      tags: ["a", "b"],
      omitted: undefined,
    })
    const xml = render(el)
    const parsed = parseDataForm(parseXml(xml))

    expect(parsed.type).toBe("submit")
    expect(parsed.formType).toBe("urn:xmpp:mam:2")
    expect(getFieldValue(parsed, "with")).toBe("juliet@capulet.lit")
    expect(getFieldValue(parsed, "start")).toBe("2026-01-01T00:00:00Z")
    expect(getFieldValue(parsed, "persistent")).toBe("1")
    expect(getFieldValues(parsed, "tags")).toEqual(["a", "b"])
    expect(getFieldValue(parsed, "omitted")).toBeUndefined()
  })

  it("parses full form metadata (title, instructions, required, desc, options)", () => {
    const xml = `<query xmlns="http://jabber.org/protocol/muc#owner">
      <x xmlns="jabber:x:data" type="form">
        <title>Room Configuration</title>
        <instructions>Fill out the form</instructions>
        <field var="FORM_TYPE" type="hidden"><value>http://jabber.org/protocol/muc#roomconfig</value></field>
        <field var="muc#roomconfig_roomname" type="text-single" label="Room Name"><desc>Human-readable name</desc><required/><value>General</value></field>
        <field var="muc#roomconfig_whois" type="list-single" label="Whois">
          <option label="Moderators"><value>moderators</value></option>
          <option label="Anyone"><value>anyone</value></option>
          <value>moderators</value>
        </field>
      </x>
    </query>`

    const forms = parseDataForms(parseXml(xml))
    expect(forms).toHaveLength(1)
    const form = forms[0]
    expect(form.title).toBe("Room Configuration")
    expect(form.instructions).toEqual(["Fill out the form"])
    expect(form.formType).toBe("http://jabber.org/protocol/muc#roomconfig")

    const nameField = form.fields.find((f) => f.var === "muc#roomconfig_roomname")
    expect(nameField).toEqual({
      var: "muc#roomconfig_roomname",
      type: "text-single",
      label: "Room Name",
      desc: "Human-readable name",
      required: true,
      values: ["General"],
    })

    const whoisField = form.fields.find((f) => f.var === "muc#roomconfig_whois")
    expect(whoisField?.options).toEqual([
      { label: "Moderators", value: "moderators" },
      { label: "Anyone", value: "anyone" },
    ])

    // Round-trip buildDataForm
    const rebuilt = parseDataForm(parseXml(render(buildDataForm(form))))
    expect(rebuilt).toEqual(form)
  })
})

describe("XEP-0059 Result Set Management (RSM)", () => {
  it("builds RSM request with max, empty <before/>, after, and index", () => {
    expect(render(buildRsmSet({ max: 20, before: true }))).toBe('<set xmlns="http://jabber.org/protocol/rsm"><max>20</max><before/></set>')
    expect(render(buildRsmSet({ max: 10, after: "id-5", index: 0 }))).toBe(
      '<set xmlns="http://jabber.org/protocol/rsm"><max>10</max><after>id-5</after><index>0</index></set>'
    )
  })

  it("parses RSM response including first/@index, last, and count", () => {
    const el = parseXml(
      '<fin xmlns="urn:xmpp:mam:2"><set xmlns="http://jabber.org/protocol/rsm"><first index="40">stanza-41</first><last>stanza-50</last><count>120</count></set></fin>'
    )
    expect(parseRsmSet(el)).toEqual({
      count: 120,
      first: "stanza-41",
      firstIndex: 40,
      last: "stanza-50",
    })
  })
})

describe("XEP-0203 Delayed Delivery", () => {
  it("builds and parses XEP-0203 <delay/> elements", () => {
    const stamp = "2026-05-10T12:30:00.000Z"
    const xml = render(buildDelay(stamp, "example.com", "Offline Storage"))
    expect(xml).toBe('<delay xmlns="urn:xmpp:delay" stamp="2026-05-10T12:30:00.000Z" from="example.com">Offline Storage</delay>')

    const parsed = parseDelay(parseXml(xml))
    expect(parsed).toEqual({
      stamp: new Date(stamp),
      rawStamp: stamp,
      from: "example.com",
      reason: "Offline Storage",
    })
  })

  it("falls back to legacy XEP-0091 jabber:x:delay stamps", () => {
    const msg = parseXml(
      '<message xmlns="jabber:client"><x xmlns="jabber:x:delay" from="capulet.com" stamp="20020910T23:08:25">Offline</x></message>'
    )
    const parsed = parseDelay(msg)
    expect(parsed?.stamp.toISOString()).toBe("2002-09-10T23:08:25.000Z")
    expect(parsed?.from).toBe("capulet.com")
    expect(parsed?.reason).toBe("Offline")
  })
})

describe("XEP-0297 Stanza Forwarding", () => {
  it("builds and unwraps <forwarded> containing a message and delay", () => {
    const inner = createElement(
      "message",
      { xmlns: "jabber:client", from: "romeo@montague.lit", to: "juliet@capulet.lit", type: "chat" },
      createElement("body", {}, "Hello!")
    )
    const forwardedXml = render(buildForwarded(inner, { stamp: "2026-06-01T10:00:00.000Z" }))

    const wrapper = parseXml(`<result xmlns="urn:xmpp:mam:2" id="arc-1">${forwardedXml}</result>`)
    const parsed = parseForwarded(wrapper)
    expect(parsed).toBeDefined()
    expect(parsed?.stanza.tagName).toBe("message")
    expect(parsed?.stanza.getAttribute("from")).toBe("romeo@montague.lit")
    expect(parsed?.stanza.getElementsByTagName("body").item(0)?.textContent).toBe("Hello!")
    expect(parsed?.delay?.stamp.toISOString()).toBe("2026-06-01T10:00:00.000Z")
  })

  it("returns undefined when <forwarded> has no inner stanza", () => {
    expect(parseForwarded(parseXml('<forwarded xmlns="urn:xmpp:forward:0"/>'))).toBeUndefined()
  })
})
