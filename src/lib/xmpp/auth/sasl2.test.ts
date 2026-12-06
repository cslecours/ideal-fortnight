import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it, vi } from "vitest"
import { b64ToBytes, b64ToUtf8, bytesToB64, utf8ToB64 } from "../../crypto/b64"
import { hmac, pbkdf2 } from "../../crypto/crypto.ponyfill"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import { CarbonsPlugin } from "../plugins/CarbonsPlugin"
import { StreamManagementPlugin } from "../plugins/StreamManagementPlugin"
import { featureDetection } from "../stream/featureDetection"
import type { XMPPPluginAPI } from "../XMPP.api"
import { XMPPConnection } from "../XMPPConnection"
import { SASLError } from "../xmpp.errors"
import { computeHtInitialResponse, doSasl2Auth, parseSasl2Feature, verifyHtResponderData } from "./sasl2"
import { computeDowngradeProtectionHash } from "./scram"

function toBuf(str: string): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder().encode(str)
  const buf = new Uint8Array(new ArrayBuffer(enc.byteLength))
  buf.set(enc)
  return buf
}

const SAMPLE_SASL2_FEATURES_XML =
  '<stream:features xmlns:stream="http://etherx.jabber.org/streams">' +
  '<authentication xmlns="urn:xmpp:sasl:2">' +
  "<mechanism>SCRAM-SHA-256</mechanism>" +
  "<mechanism>PLAIN</mechanism>" +
  "<inline>" +
  '<bind xmlns="urn:xmpp:bind:0"><inline><feature var="urn:xmpp:sm:3"/><feature var="urn:xmpp:carbons:2"/><feature var="urn:xmpp:csi:0"/></inline></bind>' +
  '<sm xmlns="urn:xmpp:sm:3"/>' +
  '<fast xmlns="urn:xmpp:fast:0"><mechanism>HT-SHA-256-NONE</mechanism></fast>' +
  "</inline>" +
  "</authentication>" +
  "</stream:features>"

describe("XEP-0388 (SASL 2) + XEP-0386 (Bind 2) + XEP-0484 (FAST)", () => {
  it("parses <authentication xmlns='urn:xmpp:sasl:2'> with inline Bind 2, SM, and FAST capabilities", () => {
    const parsed = parseSasl2Feature(featureDetection(parseXml(SAMPLE_SASL2_FEATURES_XML)))
    expect(parsed).toEqual({
      mechanisms: ["SCRAM-SHA-256", "PLAIN"],
      inline: {
        bind2: true,
        bind2Features: ["urn:xmpp:sm:3", "urn:xmpp:carbons:2", "urn:xmpp:csi:0"],
        sm: true,
        fastMechanisms: ["HT-SHA-256-NONE"],
      },
    })
  })

  it("performs SASL 2 SCRAM-SHA-256 + Bind 2 inline SM/Carbons/CSI + FAST token request with XEP-0474 verification", async () => {
    const feature = parseSasl2Feature(featureDetection(parseXml(SAMPLE_SASL2_FEATURES_XML)))
    expect(feature).toBeDefined()
    if (!feature) return

    const sent: XmlElement[] = []
    let clientNonce = ""
    let serverFirst = ""
    let step = 0

    const mockXmpp = {
      async sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T) {
        sent.push(stanza)
        step++
        if (step === 1) {
          const xml = render(stanza)
          const el = parseXml(xml)
          expect(el.tagName).toBe("authenticate")
          expect(el.getAttribute("xmlns")).toBe("urn:xmpp:sasl:2")
          expect(el.getAttribute("mechanism")).toBe("SCRAM-SHA-256")
          expect(xml).toContain('<bind xmlns="urn:xmpp:bind:0">')
          expect(xml).toContain("<tag>WebClient</tag>")
          expect(xml).toContain('<enable xmlns="urn:xmpp:sm:3" resume="true"/>')
          expect(xml).toContain('<enable xmlns="urn:xmpp:carbons:2"/>')
          expect(xml).toContain('<inactive xmlns="urn:xmpp:csi:0"/>')
          expect(xml).toContain('<request-token xmlns="urn:xmpp:fast:0" mechanism="HT-SHA-256-NONE"/>')

          const initResp = el.getElementsByTagName("initial-response").item(0)?.textContent ?? ""
          const clientFirst = b64ToUtf8(initResp)
          clientNonce = clientFirst.split("r=")[1]
          const expectedD = await computeDowngradeProtectionHash("SCRAM-SHA-256", feature.mechanisms)
          serverFirst = `r=${clientNonce}srv,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,d=${expectedD}`
          return mapper(parseXml(`<challenge xmlns="urn:xmpp:sasl:2">${utf8ToB64(serverFirst)}</challenge>`))
        }

        // Step 2: verify SCRAM response and return <success xmlns="urn:xmpp:sasl:2"> with inline results
        const salted = await pbkdf2("SHA-256", toBuf("pencil"), b64ToBytes("W22ZaJ0SNY7soEsUEjb6gQ=="), 4096, 32)
        const serverKey = await hmac("SHA-256", salted, toBuf("Server Key"))
        const authMsg = `n=alice,r=${clientNonce},${serverFirst},c=biws,r=${clientNonce}srv`
        const sig = await hmac("SHA-256", serverKey, toBuf(authMsg))
        const serverFinalB64 = utf8ToB64(`v=${bytesToB64(sig)}`)

        return mapper(
          parseXml(
            '<success xmlns="urn:xmpp:sasl:2">' +
              "<authorization-identifier>alice@example.com/WebClient-xyz</authorization-identifier>" +
              `<additional-data>${serverFinalB64}</additional-data>` +
              '<bound xmlns="urn:xmpp:bind:0"><enabled xmlns="urn:xmpp:sm:3" id="sm-99" resume="true" max="300"/></bound>' +
              '<token xmlns="urn:xmpp:fast:0" expiry="2027-01-01T00:00:00Z" token="secret-fast-token-123"/>' +
              "</success>"
          )
        )
      },
    } as unknown as XMPPPluginAPI

    const onFastToken = vi.fn()
    const result = await doSasl2Auth(
      mockXmpp,
      feature,
      { domain: "example.com", authcid: "alice", pass: "pencil" },
      {
        userAgent: { id: "ua-1", software: "ideal-fortnight" },
        bind2: { tag: "WebClient", enableSm: true, enableCarbons: true, initialCsiState: "inactive" },
        requestFastToken: true,
        onFastToken,
      }
    )

    expect(result.bound).toBe(true)
    expect(result.jid).toBe("alice@example.com/WebClient-xyz")
    expect(result.smEnabled).toEqual({ enabled: true, resume: true, id: "sm-99", max: 300 })
    expect(result.carbonsEnabled).toBe(true)
    expect(result.csiInactive).toBe(true)
    expect(result.fastToken).toEqual({
      token: "secret-fast-token-123",
      mechanism: "HT-SHA-256-NONE",
      expiry: "2027-01-01T00:00:00Z",
      count: 0,
    })
    expect(onFastToken).toHaveBeenCalledWith(result.fastToken)
  })

  it("performs 1-RTT FAST (HT-SHA-256-NONE) authentication and rejects tampered responder HMAC", async () => {
    const token = "fast-secret-token"
    const initB64 = await computeHtInitialResponse("HT-SHA-256-NONE", "alice", token)
    const rawInit = b64ToBytes(initB64)
    expect(new TextDecoder().decode(rawInit.slice(0, 5))).toBe("alice")
    expect(rawInit[5]).toBe(0x00)
    expect(rawInit.length).toBe(6 + 32)

    const validResponder = bytesToB64(await hmac("SHA-256", toBuf(token), toBuf("Responder")))
    await expect(verifyHtResponderData("HT-SHA-256-NONE", token, validResponder)).resolves.toBeUndefined()
    await expect(verifyHtResponderData("HT-SHA-256-NONE", token, bytesToB64(new Uint8Array(32)))).rejects.toBeInstanceOf(SASLError)

    const feature = parseSasl2Feature(featureDetection(parseXml(SAMPLE_SASL2_FEATURES_XML)))
    if (!feature) return

    const mockXmpp = {
      async sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T) {
        const xml = render(stanza)
        expect(xml).toContain('mechanism="HT-SHA-256-NONE"')
        expect(xml).toContain('<fast xmlns="urn:xmpp:fast:0" count="2"/>')
        expect(xml).toContain('<resume xmlns="urn:xmpp:sm:3" h="7" previd="sm-99"/>')
        expect(xml).not.toContain('<bind xmlns="urn:xmpp:bind:0"')
        return mapper(
          parseXml(
            '<success xmlns="urn:xmpp:sasl:2">' +
              "<authorization-identifier>alice@example.com/WebClient-xyz</authorization-identifier>" +
              `<additional-data>${validResponder}</additional-data>` +
              '<resumed xmlns="urn:xmpp:sm:3" h="4" previd="sm-99"/>' +
              "</success>"
          )
        )
      },
    } as unknown as XMPPPluginAPI

    const result = await doSasl2Auth(
      mockXmpp,
      feature,
      { domain: "example.com", authcid: "alice" },
      {
        fastToken: { token, mechanism: "HT-SHA-256-NONE", count: 2 },
        resumeSm: { h: 7, previd: "sm-99" },
      }
    )

    expect(result.bound).toBe(false)
    expect(result.smResumed).toEqual({ previd: "sm-99", h: 4 })
    expect(result.jid).toBe("alice@example.com/WebClient-xyz")
  })

  it("integrates SASL 2 + Bind 2 into XMPPConnection.connect() without stream restart and hydrates SM/Carbons plugins", async () => {
    const status$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Closed)
    const message$ = new Subject<string>()
    const sent: string[] = []
    const ws = {
      connectionStatus$: status$.asObservable(),
      message$: message$.asObservable(),
      get isOpen() {
        return status$.value === ConnectionStatus.Open
      },
      connect() {
        status$.next(ConnectionStatus.Connecting)
        queueMicrotask(() => status$.next(ConnectionStatus.Open))
      },
      send(data: string) {
        sent.push(data)
      },
      close() {
        status$.next(ConnectionStatus.Closed)
      },
    }

    const conn = new XMPPConnection(ws as unknown as Websocket)
    const sm = new StreamManagementPlugin(conn)
    const carbons = new CarbonsPlugin(conn)

    const connectPromise = conn.connect({
      url: "wss://example.com/ws",
      auth: { domain: "example.com", authcid: "alice", pass: "secret" },
      sasl2: {
        bind2: { tag: "Desktop", enableSm: true, enableCarbons: true },
      },
    })

    for (let i = 0; i < 6; i++) await Promise.resolve()
    expect(sent[0]).toContain('<open xmlns="urn:ietf:params:xml:ns:xmpp-framing"')

    // Advertise SASL 2 with PLAIN only for simple 1-RTT test
    message$.next(
      '<stream:features xmlns:stream="http://etherx.jabber.org/streams">' +
        '<authentication xmlns="urn:xmpp:sasl:2"><mechanism>PLAIN</mechanism><inline>' +
        '<bind xmlns="urn:xmpp:bind:0"><inline><feature var="urn:xmpp:sm:3"/><feature var="urn:xmpp:carbons:2"/></inline></bind>' +
        "</inline></authentication></stream:features>"
    )
    for (let i = 0; i < 6; i++) await Promise.resolve()
    expect(sent[1]).toContain('<authenticate xmlns="urn:xmpp:sasl:2" mechanism="PLAIN">')

    message$.next(
      '<success xmlns="urn:xmpp:sasl:2">' +
        "<authorization-identifier>alice@example.com/Desktop-1</authorization-identifier>" +
        '<bound xmlns="urn:xmpp:bind:0"><enabled xmlns="urn:xmpp:sm:3" id="sm-inline-1" resume="true"/></bound>' +
        "</success>"
    )

    await connectPromise
    for (let i = 0; i < 4; i++) await Promise.resolve()

    // No second <open/> and no legacy IQ bind or redundant SM/Carbons enable stanzas were sent!
    expect(sent).toHaveLength(2)
    expect(conn.jid).toBe("alice@example.com/Desktop-1")
    expect(sm.context).toMatchObject({ enabled: true, resume: true, id: "sm-inline-1" })
    expect(carbons.enabled).toBe(true)

    sm.dispose()
    carbons.dispose()
    await conn.disconnect()
  })
})
