import { describe, expect, it } from "vitest"
import { render } from "../../xml/render"
import { authResponseStanza, bindStanza } from "./xmlAuthMessages"

describe("stanza", () => {
  it("creates auth response stanza", () => {
    const result = render(authResponseStanza("TOKEN"))
    expect(result).toBeTruthy()
  })

  it("creates bind stanza with requested resource", () => {
    const result = render(bindStanza("my-resource"))
    expect(result).toBe('<bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><resource>my-resource</resource></bind>')
  })

  it("creates bind stanza without resource when omitted or empty", () => {
    expect(render(bindStanza())).toBe('<bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/>')
    expect(render(bindStanza(""))).toBe('<bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/>')
  })
})
