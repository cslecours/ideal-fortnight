import { BehaviorSubject, Subject } from "rxjs"
import { describe, expect, it } from "vitest"
import type { Websocket } from "../../websocket/websocket"
import { ConnectionStatus } from "../../websocket/websocket.models"
import { createElement as h } from "../../xml/createElement"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { DiscoPlugin } from "../disco/DiscoPlugin"
import { EME_NAMESPACES, emeElement, parseEme } from "../extensions/eme"
import { Namespaces } from "../namespaces"
import { PubSubPlugin } from "../plugins/PubSubPlugin"
import { XMPPConnection } from "../XMPPConnection"
import { decryptOmemoPayload, encryptOmemoPayload } from "./OmemoCrypto"
import { type DecryptedOmemoMessage, OmemoPlugin } from "./OmemoPlugin"
import { InMemoryOmemoStore } from "./OmemoStore"
import {
  buildBundleElement,
  buildDeviceListElement,
  buildEncryptedElement,
  buildSceEnvelope,
  parseBundleElement,
  parseDeviceListElement,
  parseEncryptedElement,
  parseSceEnvelope,
} from "./omemoElements"

class FakePepBroker {
  // nodeKey = `${bareJid}::${node}` -> Map<itemId, xmlString>
  private nodes = new Map<string, Map<string, string>>()

  handleIq(fromBareJid: string, iqXml: string): string {
    const iq = parseXml(iqXml)
    const id = iq.getAttribute("id") ?? "iq-1"
    const to = iq.getAttribute("to") ?? fromBareJid
    const pubsub = iq.getElementsByTagName("pubsub").item(0)
    if (!pubsub) {
      return `<iq xmlns="jabber:client" type="result" id="${id}"/>`
    }

    const publish = pubsub.getElementsByTagName("publish").item(0)
    if (publish) {
      const node = publish.getAttribute("node") ?? ""
      const item = publish.getElementsByTagName("item").item(0)
      const itemId = item?.getAttribute("id") ?? "current"
      const key = `${to}::${node}`
      let items = this.nodes.get(key)
      if (!items) {
        items = new Map()
        this.nodes.set(key, items)
      }
      items.set(itemId, item ? item.toString() : "")
      return `<iq xmlns="jabber:client" type="result" id="${id}"><pubsub xmlns="${Namespaces.PUBSUB}"><publish node="${node}"><item id="${itemId}"/></publish></pubsub></iq>`
    }

    const itemsReq = pubsub.getElementsByTagName("items").item(0)
    if (itemsReq) {
      const node = itemsReq.getAttribute("node") ?? ""
      const key = `${to}::${node}`
      const stored = this.nodes.get(key)
      const requestedIds = Array.from(itemsReq.getElementsByTagName("item"))
        .map((el) => el.getAttribute("id"))
        .filter((v): v is string => Boolean(v))

      let matchedXml = ""
      if (stored) {
        if (requestedIds.length > 0) {
          for (const rid of requestedIds) {
            const found = stored.get(rid)
            if (found) matchedXml += found
          }
        } else {
          for (const val of stored.values()) {
            matchedXml += val
          }
        }
      }
      return `<iq xmlns="jabber:client" type="result" id="${id}"><pubsub xmlns="${Namespaces.PUBSUB}"><items node="${node}">${matchedXml}</items></pubsub></iq>`
    }

    return `<iq xmlns="jabber:client" type="result" id="${id}"/>`
  }
}

class FakeWebsocket {
  private _status$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Open)
  private _message$ = new Subject<string>()
  public sent: string[] = []
  public onSend?: (xml: string) => void

  get connectionStatus$() {
    return this._status$.asObservable()
  }
  get message$() {
    return this._message$.asObservable()
  }
  get isOpen() {
    return this._status$.value === ConnectionStatus.Open
  }
  connect() {
    this._status$.next(ConnectionStatus.Open)
  }
  send(data: string) {
    this.sent.push(data)
    this.onSend?.(data)
  }
  close() {
    this._status$.next(ConnectionStatus.Closed)
  }
  receive(xml: string) {
    this._message$.next(xml)
  }
}

describe("XEP-0380 (EME) & XEP-0384 (OMEMO 2)", () => {
  it("builds and parses XEP-0380 Explicit Message Encryption elements", () => {
    const msg = parseXml(render(h("message", { xmlns: "jabber:client", type: "chat" }, [emeElement(EME_NAMESPACES.OMEMO_2, "OMEMO")])))
    expect(parseEme(msg)).toEqual({ namespace: "urn:xmpp:omemo:2", name: "OMEMO" })
  })

  it("serializes and parses OMEMO device lists, bundles, encrypted envelopes, and XEP-0420 SCE", () => {
    const devicesXml = render(buildDeviceListElement([{ id: 101, label: "Phone" }, { id: 202 }]))
    expect(parseDeviceListElement(parseXml(devicesXml))).toEqual([{ id: 101, label: "Phone" }, { id: 202 }])

    const bundle = {
      signedPreKeyId: 7,
      signedPreKeyPublic: new Uint8Array([1, 2, 3, 4]),
      signedPreKeySignature: new Uint8Array([5, 6, 7, 8]),
      identityKeyPublic: new Uint8Array([9, 10, 11, 12]),
      preKeys: [{ id: 1, publicKey: new Uint8Array([13, 14, 15, 16]) }],
    }
    const parsedBundle = parseBundleElement(parseXml(render(buildBundleElement(bundle))))
    expect(parsedBundle).toEqual(bundle)

    const encXml = render(
      buildEncryptedElement({
        sid: 101,
        keysByJid: new Map([["bob@example.com", [{ rid: 303, kex: true, data: new Uint8Array([42, 43]) }]]]),
        payload: new Uint8Array([99, 100, 101]),
      })
    )
    const parsedEnc = parseEncryptedElement(parseXml(encXml))
    expect(parsedEnc?.sid).toBe(101)
    expect(parsedEnc?.keysByJid.get("bob@example.com")).toEqual([{ rid: 303, kex: true, data: new Uint8Array([42, 43]) }])
    expect(parsedEnc?.payload).toEqual(new Uint8Array([99, 100, 101]))

    const sceXml = buildSceEnvelope({
      content: h("body", {}, "Top secret"),
      from: "alice@example.com",
      to: "bob@example.com",
      timestamp: "2026-12-03T12:00:00Z",
      rpad: "abcd1234",
    })
    const sce = parseSceEnvelope(sceXml)
    expect(sce.from).toBe("alice@example.com")
    expect(sce.to).toBe("bob@example.com")
    expect(sce.contentElements[0].textContent).toBe("Top secret")
  })

  it("encrypts and authenticates OMEMO 2 payloads via HKDF-SHA-256 + AES-256-CBC + HMAC-SHA-256", async () => {
    const plaintext = new TextEncoder().encode("Hello OMEMO 2!")
    const { ciphertext, keyAndTag } = await encryptOmemoPayload(plaintext)
    expect(keyAndTag.byteLength).toBe(48)

    const decrypted = await decryptOmemoPayload(ciphertext, keyAndTag)
    expect(new TextDecoder().decode(decrypted)).toBe("Hello OMEMO 2!")

    // Flipping a single bit in ciphertext must fail HMAC verification
    const tampered = new Uint8Array(ciphertext)
    tampered[0] ^= 0xff
    await expect(decryptOmemoPayload(tampered, keyAndTag)).rejects.toThrow("HMAC mismatch")
  })

  it("completes full end-to-end OMEMO 2 PEP publish, encrypt, send, receive, and decrypt between Alice and Bob", async () => {
    const pep = new FakePepBroker()

    const aliceWs = new FakeWebsocket()
    const aliceConn = new XMPPConnection(aliceWs as unknown as Websocket)
    aliceConn.jid = "alice@example.com/web"
    const aliceDisco = new DiscoPlugin(aliceConn)
    const alicePubSub = new PubSubPlugin(aliceConn)
    const aliceOmemo = new OmemoPlugin(aliceConn, alicePubSub, {
      store: new InMemoryOmemoStore(),
      disco: aliceDisco,
      deviceLabel: "Alice Web",
      preKeyCount: 3,
    })

    const bobWs = new FakeWebsocket()
    const bobConn = new XMPPConnection(bobWs as unknown as Websocket)
    bobConn.jid = "bob@example.com/desktop"
    const bobDisco = new DiscoPlugin(bobConn)
    const bobPubSub = new PubSubPlugin(bobConn)
    const bobOmemo = new OmemoPlugin(bobConn, bobPubSub, {
      store: new InMemoryOmemoStore(),
      disco: bobDisco,
      deviceLabel: "Bob Desktop",
      preKeyCount: 3,
    })

    aliceWs.onSend = (xml) => {
      if (xml.startsWith("<iq ")) {
        queueMicrotask(() => aliceWs.receive(pep.handleIq("alice@example.com", xml)))
      }
    }
    bobWs.onSend = (xml) => {
      if (xml.startsWith("<iq ")) {
        queueMicrotask(() => bobWs.receive(pep.handleIq("bob@example.com", xml)))
      }
    }

    await aliceOmemo.initialize()
    await bobOmemo.initialize()

    // Disco advertises urn:xmpp:omemo:2:devices+notify
    expect(aliceDisco.getOwnCapabilities().features).toContain("urn:xmpp:omemo:2:devices+notify")

    const bobReceived: DecryptedOmemoMessage[] = []
    bobOmemo.onEncryptedMessage((msg) => bobReceived.push(msg))

    // Alice sends an E2EE message to Bob
    const msgId = await aliceOmemo.sendEncryptedMessage("bob@example.com", "Secret rendezvous at 9pm")
    const wireMsg = aliceWs.sent.find((s) => s.startsWith("<message "))
    expect(wireMsg).toBeDefined()
    if (!wireMsg) return

    const wireEl = parseXml(wireMsg)
    expect(wireEl.getAttribute("id")).toBe(msgId)
    expect(parseEme(wireEl)).toEqual({ namespace: "urn:xmpp:omemo:2", name: "OMEMO" })
    expect(wireMsg).toContain('<store xmlns="urn:xmpp:hints"/>')
    expect(wireMsg).not.toContain("Secret rendezvous at 9pm")

    // Deliver the message to Bob (adding xmlns="jabber:client" as the XMPP server does on delivery)
    const deliveredXml = wireMsg.replace("<message ", '<message xmlns="jabber:client" ')
    bobWs.receive(deliveredXml)
    await new Promise((r) => setTimeout(r, 30))

    expect(bobReceived).toHaveLength(1)
    expect(bobReceived[0]).toMatchObject({
      senderBareJid: "alice@example.com",
      senderDeviceId: aliceOmemo.deviceId,
      isCarbon: false,
      body: "Secret rendezvous at 9pm",
    })

    // Marking Bob's device as untrusted prevents Alice from encrypting to it
    if (bobOmemo.deviceId) {
      await aliceOmemo.setDeviceTrust("bob@example.com", bobOmemo.deviceId, "untrusted")
    }
    await expect(aliceOmemo.sendEncryptedMessage("bob@example.com", "Blocked")).rejects.toThrow(
      "No trusted OMEMO recipient devices available"
    )

    aliceOmemo.dispose()
    bobOmemo.dispose()
    aliceDisco.dispose()
    bobDisco.dispose()
    await aliceConn.unsubscribe()
    await bobConn.unsubscribe()
  })
})
