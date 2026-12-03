import { describe, expect, it } from "vitest"
import { getBareJidFromJid, getDomain, getNodeFromJid, getResourceFromJid, parseJid } from "./jid"

describe("jid", () => {
  it("parses full JIDs", () => {
    expect(parseJid("jid@domain.com/test")).toEqual({
      local: "jid",
      domain: "domain.com",
      resource: "test",
      bare: "jid@domain.com",
    })
    expect(getNodeFromJid("jid@domain.com/test")).toBe("jid")
    expect(getDomain("jid@domain.com/test")).toBe("domain.com")
    expect(getResourceFromJid("jid@domain.com/test")).toBe("test")
    expect(getBareJidFromJid("jid@domain.com/test")).toBe("jid@domain.com")
  })

  it("handles bare JIDs without a resource", () => {
    expect(getNodeFromJid("alice@example.com")).toBe("alice")
    expect(getDomain("alice@example.com")).toBe("example.com")
    expect(getResourceFromJid("alice@example.com")).toBeUndefined()
    expect(getBareJidFromJid("alice@example.com")).toBe("alice@example.com")
  })

  it("handles domain-only JIDs", () => {
    expect(getNodeFromJid("example.com")).toBeUndefined()
    expect(getDomain("example.com")).toBe("example.com")
    expect(getResourceFromJid("example.com")).toBeUndefined()
    expect(getBareJidFromJid("example.com")).toBe("example.com")
  })

  it("handles resources containing slashes and @ signs", () => {
    expect(parseJid("juliet@capulet.lit/room/foo@bar")).toEqual({
      local: "juliet",
      domain: "capulet.lit",
      resource: "room/foo@bar",
      bare: "juliet@capulet.lit",
    })
    expect(parseJid("example.com/foo@bar")).toEqual({
      local: undefined,
      domain: "example.com",
      resource: "foo@bar",
      bare: "example.com",
    })
  })

  it("handles empty JID and trailing slash", () => {
    expect(parseJid("")).toEqual({
      local: undefined,
      domain: "",
      resource: undefined,
      bare: "",
    })
    expect(getResourceFromJid("alice@example.com/")).toBeUndefined()
  })
})
