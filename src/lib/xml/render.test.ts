import { describe, expect, it } from "vitest"
import { createElement } from "./createElement"
import { parseXml } from "./parseXml"
import { createDocumentElement, render } from "./render"

describe("lib", () => {
  it("works", () => {
    const element = createElement(
      "presence",
      { from: "juliet@capulet.lit/orchard", to: "romeo@montague.lit/lane" },
      createElement("status", undefined, "Available")
    )
    const result = render(element)
    const expected = '<presence from="juliet@capulet.lit/orchard" to="romeo@montague.lit/lane"><status>Available</status></presence>'
    expect(result).toBe(expected)
  })

  it("works for a single element", () => {
    const element = createElement("status", undefined, "Available")
    const result = render(element)
    const expected = "<status>Available</status>"
    expect(result).toBe(expected)
  })

  it("supports streams stanzas", () => {
    const element = createElement("stream:error", undefined, [
      createElement("defined-condition", { xmlns: "urn:ietf:params:xml:xmpp-streams" }),
      createElement("text", { xmlns: "urn:ietf:params:xml:ns:xmpp-streams", "xml:lang": "langcode" }, "OPTIONAL descriptive text"),
      "[OPTIONAL application-specific condition element]",
    ])
    const result = render(element)
    expect(result).toEqual(
      '<stream:error><defined-condition xmlns="urn:ietf:params:xml:xmpp-streams"/><text xmlns="urn:ietf:params:xml:ns:xmpp-streams" xml:lang="langcode">OPTIONAL descriptive text</text>[OPTIONAL application-specific condition element]</stream:error>'
    )
  })

  it("renders sibling element arrays without comma separators", () => {
    const result = render([createElement("show", {}, "chat"), createElement("status", {}, "Online")])
    expect(result).toBe("<show>chat</show><status>Online</status>")
  })

  it("propagates namespaces cleanly with createElementNS", () => {
    const stanza = createElement(
      "iq",
      { type: "set", xmlns: "jabber:client" },
      createElement("bind", { xmlns: "urn:ietf:params:xml:ns:xmpp-bind" }, createElement("resource", {}, "web"))
    )
    const el = createDocumentElement(stanza) as Element
    const bind = el.firstChild as Element
    const resource = bind.firstChild as Element

    expect(el.namespaceURI).toBe("jabber:client")
    expect(bind.namespaceURI).toBe("urn:ietf:params:xml:ns:xmpp-bind")
    expect(resource.namespaceURI).toBe("urn:ietf:params:xml:ns:xmpp-bind")
    expect(render(stanza)).toBe(
      '<iq type="set" xmlns="jabber:client"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><resource>web</resource></bind></iq>'
    )
  })

  it("parses XML with declarations and leading comments using documentElement", () => {
    const el = parseXml('<?xml version="1.0" encoding="UTF-8"?><!-- comment --><open xmlns="urn:ietf:params:xml:ns:xmpp-framing"/>')
    expect(el.tagName).toBe("open")
    expect(el.getAttribute("xmlns")).toBe("urn:ietf:params:xml:ns:xmpp-framing")
  })
})
