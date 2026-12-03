import { describe, expect, it } from "vitest"
import { b64ToUtf8, utf8ToB64 } from "../../crypto/b64"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import { extractChannelBindingTypes, featureDetection } from "../stream/featureDetection"
import type { XMPPPluginAPI } from "../XMPP.api"
import { SASLError } from "../xmpp.errors"
import { doAuth } from "./auth"
import { buildDowngradeProtectionString, computeDowngradeProtectionHash, createScramSession } from "./scram"

describe("SCRAM SASL (RFC 5802 / RFC 7677)", () => {
  it("matches official RFC 5802 §5 SCRAM-SHA-1 test vector", async () => {
    const session = await createScramSession(
      "SCRAM-SHA-1",
      { domain: "example.com", authcid: "user", pass: "pencil" },
      "fyko+d2lbbFgONRv9qkxdawL"
    )

    expect(session.clientFirstMessage).toBe("n,,n=user,r=fyko+d2lbbFgONRv9qkxdawL")

    const clientFinal = await session.processServerFirst("r=fyko+d2lbbFgONRv9qkxdawL3rfcNHYJY1ZVvWVs7j,s=QSXCR+Q6sek8bf92,i=4096")
    expect(clientFinal).toBe("c=biws,r=fyko+d2lbbFgONRv9qkxdawL3rfcNHYJY1ZVvWVs7j,p=v0X8v3Bz2T0CJGbJQyF0X+HI4Ts=")

    expect(() => session.verifyServerFinal("v=rmF9pqV8S7suAoZWja4dJRkFsKQ=")).not.toThrow()
  })

  it("matches official RFC 7677 §3 SCRAM-SHA-256 test vector", async () => {
    const session = await createScramSession(
      "SCRAM-SHA-256",
      { domain: "example.com", authcid: "user", pass: "pencil" },
      "rOprNGfwEbeRWgbNEkqO"
    )

    expect(session.clientFirstMessage).toBe("n,,n=user,r=rOprNGfwEbeRWgbNEkqO")

    const clientFinal = await session.processServerFirst(
      "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096"
    )
    expect(clientFinal).toBe("c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=")

    expect(() => session.verifyServerFinal("v=6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=")).not.toThrow()
  })

  it("escapes '=' and ',' in authcid and includes differing authzid in GS2 header", async () => {
    const session = await createScramSession(
      "SCRAM-SHA-256",
      { domain: "example.com", authcid: "a=b,c", authzid: "admin@example.com", pass: "pw" },
      "nonce123"
    )
    expect(session.clientFirstMessage).toBe("n,a=admin@example.com,n=a=3Db=2Cc,r=nonce123")
  })

  it("rejects server challenge whose nonce does not extend client nonce", async () => {
    const session = await createScramSession("SCRAM-SHA-256", { domain: "example.com", authcid: "user", pass: "pencil" }, "clientNonce")

    await expect(session.processServerFirst("r=wrongNonceExtra,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096")).rejects.toMatchObject({
      name: "SASLError",
      condition: "invalid-server-nonce",
    })
  })

  it("rejects invalid server signature in server-final", async () => {
    const session = await createScramSession(
      "SCRAM-SHA-1",
      { domain: "example.com", authcid: "user", pass: "pencil" },
      "fyko+d2lbbFgONRv9qkxdawL"
    )
    await session.processServerFirst("r=fyko+d2lbbFgONRv9qkxdawL3rfcNHYJY1ZVvWVs7j,s=QSXCR+Q6sek8bf92,i=4096")

    expect(() => session.verifyServerFinal("v=AAAAAAAAAAAAAAAAAAAAAAAAAAA=")).toThrow(SASLError)
  })

  it("prefers SCRAM-SHA-256 over PLAIN in doAuth and completes multi-step exchange", async () => {
    const sent: XmlElement[] = []
    let step = 0
    const mockXmpp = {
      async sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T) {
        sent.push(stanza)
        step++
        if (step === 1) {
          const authEl = parseXml(render(stanza))
          expect(authEl.getAttribute("mechanism")).toBe("SCRAM-SHA-256")
          const clientFirst = b64ToUtf8(authEl.textContent ?? "")
          const clientNonce = clientFirst.split("r=")[1]

          // Build a valid server-first challenge using the client's nonce
          const serverFirst = `r=${clientNonce}serverPart,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096`
          // Save expected server signature by computing with same parameters
          const verifierSession = await createScramSession(
            "SCRAM-SHA-256",
            { domain: "example.com", authcid: "user", pass: "pencil" },
            clientNonce
          )
          await verifierSession.processServerFirst(serverFirst)
          ;(mockXmpp as unknown as { serverFirst: string; clientNonce: string }).serverFirst = serverFirst
          ;(mockXmpp as unknown as { serverFirst: string; clientNonce: string }).clientNonce = clientNonce

          const challengeEl = parseXml(`<challenge xmlns="urn:ietf:params:xml:ns:xmpp-sasl">${utf8ToB64(serverFirst)}</challenge>`)
          return mapper(challengeEl)
        }

        // Step 2: compute matching ServerSignature using Web Crypto for the same test vector
        const { serverFirst, clientNonce } = mockXmpp as unknown as { serverFirst: string; clientNonce: string }
        const { b64ToBytes, bytesToB64 } = await import("../../crypto/b64")
        const { hmac, pbkdf2 } = await import("../../crypto/crypto.ponyfill")
        const enc = new TextEncoder()
        const toBuf = (s: string) => {
          const e = enc.encode(s)
          const b = new Uint8Array(new ArrayBuffer(e.byteLength))
          b.set(e)
          return b
        }
        const salted = await pbkdf2("SHA-256", toBuf("pencil"), b64ToBytes("W22ZaJ0SNY7soEsUEjb6gQ=="), 4096, 32)
        const serverKey = await hmac("SHA-256", salted, toBuf("Server Key"))
        const authMsg = `n=user,r=${clientNonce},${serverFirst},c=biws,r=${clientNonce}serverPart`
        const sig = await hmac("SHA-256", serverKey, toBuf(authMsg))
        const serverFinal = `v=${bytesToB64(sig)}`
        const successEl = parseXml(`<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl">${utf8ToB64(serverFinal)}</success>`)
        return mapper(successEl)
      },
    } as unknown as XMPPPluginAPI

    const ok = await doAuth(mockXmpp, ["PLAIN", "SCRAM-SHA-1", "SCRAM-SHA-256"], {
      domain: "example.com",
      authcid: "user",
      pass: "pencil",
    })

    expect(ok).toBe(true)
    expect(sent).toHaveLength(2)
    expect(sent[0].tagName).toBe("auth")
    expect(sent[1].tagName).toBe("response")
  })

  it("matches XEP-0474 §6.3 test vector and verifies d= hash in server-first", async () => {
    const legacyHash = await computeDowngradeProtectionHash(
      "SCRAM-SHA-1",
      ["SCRAM-SHA-1-PLUS", "SCRAM-SHA-1"],
      ["tls-server-end-point", "tls-exporter"],
      "comma-pipe"
    )
    expect(legacyHash).toBe("dRc3RenuSY9ypgPpERowoaySQZY=")

    const mechanisms = ["PLAIN", "SCRAM-SHA-256", "SCRAM-SHA-1"]
    const channelBindings = ["tls-exporter"]
    expect(buildDowngradeProtectionString(mechanisms, channelBindings)).toBe("PLAIN\x1eSCRAM-SHA-1\x1eSCRAM-SHA-256\x1ftls-exporter")

    const expectedD = await computeDowngradeProtectionHash("SCRAM-SHA-256", mechanisms, channelBindings)
    const session = await createScramSession(
      "SCRAM-SHA-256",
      { domain: "example.com", authcid: "user", pass: "pencil" },
      "rOprNGfwEbeRWgbNEkqO",
      { mechanisms, channelBindings }
    )

    const clientFinal = await session.processServerFirst(`r=rOprNGfwEbeRWgbNEkqOserver,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,d=${expectedD}`)
    expect(clientFinal).toContain("p=")
    expect(session.downgradeProtected).toBe(true)
  })

  it("rejects MITM downgrade when server d= hash does not match advertised mechanisms", async () => {
    // Server actually advertised SCRAM-SHA-256-PLUS + SCRAM-SHA-256, but MITM stripped -PLUS
    const realServerHash = await computeDowngradeProtectionHash("SCRAM-SHA-256", ["SCRAM-SHA-256", "SCRAM-SHA-256-PLUS"], ["tls-exporter"])
    const session = await createScramSession("SCRAM-SHA-256", { domain: "example.com", authcid: "user", pass: "pencil" }, "clientNonce", {
      mechanisms: ["SCRAM-SHA-256"],
      channelBindings: ["tls-exporter"],
    })

    await expect(
      session.processServerFirst(`r=clientNonceServer,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,d=${realServerHash}`)
    ).rejects.toMatchObject({
      name: "SASLError",
      condition: "downgrade-detected",
    })
  })

  it("enforces requireDowngradeProtection and parses XEP-0440 channel bindings from stream features", async () => {
    const featuresEl = parseXml(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams">' +
        '<sasl-channel-binding xmlns="urn:xmpp:sasl-cb:0"><channel-binding type="tls-exporter"/><channel-binding type="tls-server-end-point"/></sasl-channel-binding>' +
        "</stream:features>"
    )
    expect(extractChannelBindingTypes(featureDetection(featuresEl))).toEqual(["tls-exporter", "tls-server-end-point"])

    const session = await createScramSession("SCRAM-SHA-256", { domain: "example.com", authcid: "user", pass: "pencil" }, "clientNonce", {
      mechanisms: ["SCRAM-SHA-256"],
      requireDowngradeProtection: true,
    })

    await expect(session.processServerFirst("r=clientNonceServer,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096")).rejects.toMatchObject({
      name: "SASLError",
      condition: "downgrade-protection-missing",
    })
  })
})
