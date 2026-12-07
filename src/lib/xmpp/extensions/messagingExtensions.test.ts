import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import { Namespaces } from "../namespaces"
import { noCopyHint, noPermanentStoreHint, noStoreHint, parseHints, storeHint } from "./hints"
import { isValidCorrectionSender, parseMessageCorrection, replaceElement } from "./messageCorrection"
import { occupantIdElement, parseOccupantId } from "./occupantId"
import { parseReactions, reactionsElement } from "./reactions"
import { fallbackElement, parseFallbacks, parseReply, replyElement, stripFallbackBody } from "./replies"
import { moderatedRetractElement, moderateMessageElement, parseRetraction, retractElement } from "./retraction"

describe("Modern Messaging Extensions (XEP-0334, 0308, 0444, 0461/0428, 0421, 0424/0425)", () => {
  it("builds and parses XEP-0334 Message Processing Hints", () => {
    expect(render(noStoreHint())).toBe('<no-store xmlns="urn:xmpp:hints"/>')
    expect(render(noCopyHint())).toBe('<no-copy xmlns="urn:xmpp:hints"/>')
    expect(render(noPermanentStoreHint())).toBe('<no-permanent-store xmlns="urn:xmpp:hints"/>')
    expect(render(storeHint())).toBe('<store xmlns="urn:xmpp:hints"/>')

    const msg = parseXml('<message xmlns="jabber:client"><no-store xmlns="urn:xmpp:hints"/><no-copy xmlns="urn:xmpp:hints"/></message>')
    expect(parseHints(msg)).toEqual(["no-store", "no-copy"])
  })

  it("builds, parses, and validates sender for XEP-0308 Last Message Correction", () => {
    expect(render(replaceElement("orig-1"))).toBe('<replace xmlns="urn:xmpp:message-correct:0" id="orig-1"/>')

    const msg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com/phone" type="chat"><body>Fixed typo</body><replace xmlns="urn:xmpp:message-correct:0" id="orig-1"/></message>'
    )
    expect(parseMessageCorrection(msg)).toEqual({
      replaceId: "orig-1",
      from: "bob@example.com/phone",
      body: "Fixed typo",
    })

    // 1:1 chat: bare JID must match across resources
    expect(isValidCorrectionSender("bob@example.com/desktop", "bob@example.com/phone")).toBe(true)
    expect(isValidCorrectionSender("bob@example.com/desktop", "mallory@example.com/phone")).toBe(false)

    // MUC: full occupant JID must match
    expect(isValidCorrectionSender("room@conf.example/bob", "room@conf.example/bob", { isGroupchat: true })).toBe(true)
    expect(isValidCorrectionSender("room@conf.example/bob", "room@conf.example/alice", { isGroupchat: true })).toBe(false)
  })

  it("builds and parses XEP-0444 Message Reactions including reaction clearing", () => {
    expect(render(reactionsElement("msg-1", ["👍", "🎉"]))).toBe(
      '<reactions xmlns="urn:xmpp:reactions:0" id="msg-1"><reaction>👍</reaction><reaction>🎉</reaction></reactions>'
    )
    expect(render(reactionsElement("msg-1", []))).toBe('<reactions xmlns="urn:xmpp:reactions:0" id="msg-1"/>')

    const msg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com/phone" type="chat"><reactions xmlns="urn:xmpp:reactions:0" id="msg-1"><reaction>👍</reaction><reaction>❤️</reaction></reactions></message>'
    )
    expect(parseReactions(msg)).toEqual({
      id: "msg-1",
      reactions: ["👍", "❤️"],
      from: "bob@example.com/phone",
    })

    const clearMsg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com/phone" type="chat"><reactions xmlns="urn:xmpp:reactions:0" id="msg-1"/></message>'
    )
    expect(parseReactions(clearMsg)).toEqual({
      id: "msg-1",
      reactions: [],
      from: "bob@example.com/phone",
    })
  })

  it("builds and parses XEP-0461 Replies + XEP-0428 Fallback Indication using Unicode code points", () => {
    expect(render(replyElement("msg-42", "bob@example.com/phone"))).toBe(
      '<reply xmlns="urn:xmpp:reply:0" to="bob@example.com/phone" id="msg-42"/>'
    )
    expect(render(fallbackElement(Namespaces.REPLY, { body: { start: 0, end: 7 } }))).toBe(
      '<fallback xmlns="urn:xmpp:fallback:0" for="urn:xmpp:reply:0"><body start="0" end="7"/></fallback>'
    )

    // Note: "👋" is 1 Unicode code point (2 UTF-16 code units). "> 👋 hi\n" is 7 code points (8 UTF-16 units).
    const quotedBody = "> 👋 hi\nActual reply"
    const msg = parseXml(`
      <message xmlns="jabber:client" from="alice@example.com/web" type="chat">
        <body>${quotedBody}</body>
        <reply xmlns="urn:xmpp:reply:0" to="bob@example.com/phone" id="msg-42"/>
        <fallback xmlns="urn:xmpp:fallback:0" for="urn:xmpp:reply:0"><body start="0" end="7"/></fallback>
      </message>
    `)

    expect(parseReply(msg)).toEqual({ id: "msg-42", to: "bob@example.com/phone" })
    const fallbacks = parseFallbacks(msg)
    expect(fallbacks).toEqual([{ forNamespace: Namespaces.REPLY, body: { start: 0, end: 7 } }])
    expect(stripFallbackBody(quotedBody, fallbacks, Namespaces.REPLY)).toBe("Actual reply")
  })

  it("builds and parses XEP-0424 Message Retractions and MAM tombstones", () => {
    expect(render(retractElement("msg-99"))).toBe('<retract xmlns="urn:xmpp:message-retract:1" id="msg-99"/>')

    const liveMsg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com/phone" type="chat"><retract xmlns="urn:xmpp:message-retract:1" id="msg-99"/></message>'
    )
    expect(parseRetraction(liveMsg)).toEqual({
      id: "msg-99",
      from: "bob@example.com/phone",
      isTombstone: false,
    })

    const tombstoneMsg = parseXml(
      '<message xmlns="jabber:client" from="bob@example.com/phone" type="chat"><retracted xmlns="urn:xmpp:message-retract:1" id="msg-99" stamp="2026-06-01T10:00:00.000Z"/></message>'
    )
    const parsedTombstone = parseRetraction(tombstoneMsg)
    expect(parsedTombstone?.id).toBe("msg-99")
    expect(parsedTombstone?.isTombstone).toBe(true)
    expect(parsedTombstone?.stamp?.toISOString()).toBe("2026-06-01T10:00:00.000Z")
  })

  it("builds and parses XEP-0421 Occupant IDs and validates groupchat corrections across nick changes", () => {
    expect(render(occupantIdElement("occ-hash-1"))).toBe('<occupant-id xmlns="urn:xmpp:occupant-id:0" id="occ-hash-1"/>')

    const msg = parseXml(
      '<message xmlns="jabber:client" from="room@conf.example/new-nick" type="groupchat"><body>Fixed</body><occupant-id xmlns="urn:xmpp:occupant-id:0" id="occ-hash-1"/></message>'
    )
    expect(parseOccupantId(msg)).toBe("occ-hash-1")

    // Same occupant ID in same room validates correction even after nick change
    expect(
      isValidCorrectionSender("room@conf.example/old-nick", "room@conf.example/new-nick", {
        isGroupchat: true,
        originalOccupantId: "occ-hash-1",
        correctionOccupantId: "occ-hash-1",
      })
    ).toBe(true)

    // Different occupant ID fails even if same nick (e.g. nick reused by another user)
    expect(
      isValidCorrectionSender("room@conf.example/alice", "room@conf.example/alice", {
        isGroupchat: true,
        originalOccupantId: "occ-hash-1",
        correctionOccupantId: "occ-hash-2",
      })
    ).toBe(false)

    // Different room fails even with matching occupant ID
    expect(
      isValidCorrectionSender("room-a@conf.example/alice", "room-b@conf.example/alice", {
        isGroupchat: true,
        originalOccupantId: "occ-hash-1",
        correctionOccupantId: "occ-hash-1",
      })
    ).toBe(false)
  })

  it("builds and parses XEP-0425 Moderated Message Retractions (IQ request, live broadcast, and MAM tombstone)", () => {
    expect(render(moderateMessageElement("stanza-1", "Off-topic spam"))).toBe(
      '<moderate xmlns="urn:xmpp:message-moderate:1" id="stanza-1"><retract xmlns="urn:xmpp:message-retract:1"/><reason>Off-topic spam</reason></moderate>'
    )

    expect(
      render(
        moderatedRetractElement("stanza-1", {
          by: "room@conf.example/mod",
          occupantId: "mod-occ-1",
          reason: "Spam",
        })
      )
    ).toBe(
      '<retract xmlns="urn:xmpp:message-retract:1" id="stanza-1"><moderated xmlns="urn:xmpp:message-moderate:1" by="room@conf.example/mod"><occupant-id xmlns="urn:xmpp:occupant-id:0" id="mod-occ-1"/></moderated><reason>Spam</reason></retract>'
    )

    const liveBroadcast = parseXml(
      `<message xmlns="jabber:client" type="groupchat" from="room@conf.example">
        <retract xmlns="urn:xmpp:message-retract:1" id="stanza-1">
          <moderated xmlns="urn:xmpp:message-moderate:1" by="room@conf.example/mod">
            <occupant-id xmlns="urn:xmpp:occupant-id:0" id="mod-occ-1"/>
          </moderated>
          <reason>Spam</reason>
        </retract>
      </message>`
    )
    expect(parseRetraction(liveBroadcast)).toEqual({
      id: "stanza-1",
      from: "room@conf.example",
      isTombstone: false,
      moderated: { by: "room@conf.example/mod", occupantId: "mod-occ-1" },
      reason: "Spam",
    })

    // In-place MAM tombstone where <retracted/> omits `id` and relies on <stanza-id/>
    const mamTombstone = parseXml(
      `<message xmlns="jabber:client" type="groupchat" from="room@conf.example/troll">
        <stanza-id xmlns="urn:xmpp:sid:0" by="room@conf.example" id="stanza-2"/>
        <retracted xmlns="urn:xmpp:message-retract:1" stamp="2026-06-01T12:00:00.000Z">
          <moderated xmlns="urn:xmpp:message-moderate:1" by="room@conf.example/mod"/>
          <reason>Removed</reason>
        </retracted>
      </message>`
    )
    const parsed = parseRetraction(mamTombstone)
    expect(parsed).toMatchObject({
      id: "stanza-2",
      from: "room@conf.example/troll",
      isTombstone: true,
      moderated: { by: "room@conf.example/mod" },
      reason: "Removed",
    })
    expect(parsed?.stamp?.toISOString()).toBe("2026-06-01T12:00:00.000Z")
  })
})
