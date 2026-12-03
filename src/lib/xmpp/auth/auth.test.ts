import { describe, expect, it } from "vitest"
import { b64ToUtf8 } from "../../crypto/b64"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import type { XMPPPluginAPI } from "../XMPP.api"
import { SASLError } from "../xmpp.errors"
import { doAuth } from "./auth"

function createMockXmpp(replyXml: string) {
  const sent: XmlElement[] = []
  const xmpp = {
    async sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T) {
      sent.push(stanza)
      return mapper(parseXml(replyXml))
    },
  } as unknown as XMPPPluginAPI
  return { xmpp, sent }
}

describe("SASL ANONYMOUS (RFC 4505)", () => {
  it("authenticates anonymously with an empty <auth mechanism='ANONYMOUS'/> when anonymous is true", async () => {
    const { xmpp, sent } = createMockXmpp('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')

    const ok = await doAuth(xmpp, ["PLAIN", "ANONYMOUS"], {
      domain: "anon.example.com",
      anonymous: true,
    })

    expect(ok).toBe(true)
    expect(sent).toHaveLength(1)
    expect(render(sent[0])).toBe('<auth xmlns="urn:ietf:params:xml:ns:xmpp-sasl" mechanism="ANONYMOUS"/>')
  })

  it("base64-encodes optional RFC 4505 trace information", async () => {
    const { xmpp, sent } = createMockXmpp('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')

    await doAuth(xmpp, ["ANONYMOUS"], {
      domain: "anon.example.com",
      trace: "guest-session-42",
    })

    const authEl = parseXml(render(sent[0]))
    expect(authEl.getAttribute("mechanism")).toBe("ANONYMOUS")
    expect(b64ToUtf8(authEl.textContent ?? "")).toBe("guest-session-42")
  })

  it("never silently downgrades credentialed auth to ANONYMOUS", async () => {
    const { xmpp } = createMockXmpp('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')

    await expect(
      doAuth(xmpp, ["ANONYMOUS"], {
        domain: "example.com",
        authcid: "alice",
        pass: "secret",
      })
    ).rejects.toMatchObject({
      name: "SASLError",
      condition: "no-supported-mechanism",
    })
  })

  it("fails with SASLError when anonymous is requested but server does not advertise ANONYMOUS", async () => {
    const { xmpp } = createMockXmpp('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>')

    await expect(
      doAuth(xmpp, ["SCRAM-SHA-256", "PLAIN"], {
        domain: "example.com",
        anonymous: true,
      })
    ).rejects.toBeInstanceOf(SASLError)
  })
})
