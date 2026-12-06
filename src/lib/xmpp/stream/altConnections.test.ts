import { describe, expect, it, vi } from "vitest"
import { ALT_CONNECTION_REL, discoverAltConnections, discoverWebSocketUrl, parseHostMetaJson, parseHostMetaXml } from "./altConnections"

function fakeResponse(body: string, status = 200, contentType = "application/xrd+xml"): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name: string) {
        return name.toLowerCase() === "content-type" ? contentType : null
      },
    },
    text: async () => body,
  } as unknown as Response
}

describe("XEP-0156 alt-connection discovery", () => {
  it("parses XML XRD host-meta documents", () => {
    const xml = `<?xml version='1.0' encoding='utf-8'?>
      <XRD xmlns='http://docs.oasis-open.org/ns/xri/xrd-1.0'>
        <Link rel="urn:xmpp:alt-connections:websocket" href="wss://chat.example.com:5281/ws"/>
        <Link rel="urn:xmpp:alt-connections:xbosh" href="https://chat.example.com:5281/bosh"/>
      </XRD>`

    expect(parseHostMetaXml(xml)).toEqual([
      { rel: ALT_CONNECTION_REL.WEBSOCKET, href: "wss://chat.example.com:5281/ws" },
      { rel: ALT_CONNECTION_REL.BOSH, href: "https://chat.example.com:5281/bosh" },
    ])
  })

  it("parses JSON JRD host-meta documents", () => {
    const json = JSON.stringify({
      links: [
        { rel: "urn:xmpp:alt-connections:websocket", href: "wss://example.org/xmpp-websocket" },
        { rel: "urn:xmpp:alt-connections:xbosh", href: "https://example.org/http-bind" },
      ],
    })

    expect(parseHostMetaJson(json)).toEqual([
      { rel: ALT_CONNECTION_REL.WEBSOCKET, href: "wss://example.org/xmpp-websocket" },
      { rel: ALT_CONNECTION_REL.BOSH, href: "https://example.org/http-bind" },
    ])
  })

  it("discovers WebSocket URL from a full JID via /.well-known/host-meta XML", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe("https://example.com/.well-known/host-meta")
      return fakeResponse(
        `<XRD xmlns="http://docs.oasis-open.org/ns/xri/xrd-1.0">
          <Link rel="urn:xmpp:alt-connections:websocket" href="wss://ws.example.com/xmpp"/>
          <Link rel="urn:xmpp:alt-connections:xbosh" href="https://bosh.example.com/http-bind"/>
        </XRD>`
      )
    })

    const url = await discoverWebSocketUrl("alice@example.com/phone", {
      fetch: mockFetch as unknown as typeof fetch,
    })

    expect(url).toBe("wss://ws.example.com/xmpp")
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it("falls back to /.well-known/host-meta.json when XML host-meta returns 404", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/.well-known/host-meta")) {
        return fakeResponse("Not Found", 404, "text/plain")
      }
      expect(String(url)).toBe("https://example.net/.well-known/host-meta.json")
      return fakeResponse(
        JSON.stringify({
          links: [{ rel: "urn:xmpp:alt-connections:websocket", href: "wss://example.net/ws" }],
        }),
        200,
        "application/jrd+json"
      )
    })

    const result = await discoverAltConnections("example.net", {
      fetch: mockFetch as unknown as typeof fetch,
    })

    expect(result.domain).toBe("example.net")
    expect(result.websocket).toEqual(["wss://example.net/ws"])
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it("throws when no valid WebSocket endpoint is advertised", async () => {
    const mockFetch = vi.fn(async () =>
      fakeResponse(
        JSON.stringify({
          links: [
            { rel: "urn:xmpp:alt-connections:xbosh", href: "https://example.com/bosh" },
            { rel: "urn:xmpp:alt-connections:websocket", href: "javascript:alert(1)" },
          ],
        }),
        200,
        "application/jrd+json"
      )
    )

    await expect(
      discoverWebSocketUrl("bob@example.com", {
        preferJson: true,
        fetch: mockFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow('No XEP-0156 WebSocket endpoint found for domain "example.com"')
  })
})
