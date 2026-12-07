import { describe, expect, it } from "vitest"
import { parseXml } from "../lib/index"
import { applyDeliveryStatus, buildReplyFallback, ingestMessageElement, summarizeReactions } from "./messageStore"
import type { ChatMessageItem } from "./models"

const baseCtx = {
  ownJid: "alice@example.com/web",
  archiveJid: "alice@example.com",
  isGroupchat: false,
}

describe("testjig messageStore", () => {
  it("deduplicates messages by XEP-0359 origin-id and merges trusted stanza-id", () => {
    const outgoing = parseXml(
      `<message xmlns="jabber:client" id="m-1" from="alice@example.com/web" to="bob@example.com" type="chat">
        <body>Hello Bob</body>
        <origin-id xmlns="urn:xmpp:sid:0" id="orig-1"/>
      </message>`
    )
    const archived = parseXml(
      `<message xmlns="jabber:client" id="m-1" from="alice@example.com/web" to="bob@example.com" type="chat">
        <body>Hello Bob</body>
        <origin-id xmlns="urn:xmpp:sid:0" id="orig-1"/>
        <stanza-id xmlns="urn:xmpp:sid:0" id="srv-99" by="alice@example.com"/>
      </message>`
    )

    let list: ChatMessageItem[] = []
    list = ingestMessageElement(list, outgoing, baseCtx)
    list = ingestMessageElement(list, archived, baseCtx)

    expect(list).toHaveLength(1)
    expect(list[0].originId).toBe("orig-1")
    expect(list[0].stanzaId).toBe("srv-99")
    expect(list[0].isFromMe).toBe(true)
    expect(list[0].deliveryStatus).toBe("sent")
  })

  it("applies XEP-0308 corrections only from the authorized sender", () => {
    const original = parseXml(
      `<message xmlns="jabber:client" id="m-1" from="bob@example.com/phone" to="alice@example.com" type="chat">
        <body>Helo world</body>
      </message>`
    )
    const spoofed = parseXml(
      `<message xmlns="jabber:client" id="m-2" from="mallory@example.com/x" to="alice@example.com" type="chat">
        <body>Hacked</body>
        <replace xmlns="urn:xmpp:message-correct:0" id="m-1"/>
      </message>`
    )
    const valid = parseXml(
      `<message xmlns="jabber:client" id="m-3" from="bob@example.com/desktop" to="alice@example.com" type="chat">
        <body>Hello world</body>
        <replace xmlns="urn:xmpp:message-correct:0" id="m-1"/>
      </message>`
    )

    let list: ChatMessageItem[] = []
    list = ingestMessageElement(list, original, baseCtx)
    list = ingestMessageElement(list, spoofed, baseCtx)
    expect(list[0].body).toBe("Helo world")
    expect(list[0].edited).toBeUndefined()

    list = ingestMessageElement(list, valid, baseCtx)
    expect(list[0].body).toBe("Hello world")
    expect(list[0].edited).toBe(true)
  })

  it("tracks XEP-0444 reactions per sender and clears when empty", () => {
    const original = parseXml(
      `<message xmlns="jabber:client" id="m-10" from="bob@example.com/phone" to="alice@example.com" type="chat">
        <body>Nice!</body>
      </message>`
    )
    const bobReact = parseXml(
      `<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com" type="chat">
        <reactions xmlns="urn:xmpp:reactions:0" id="m-10"><reaction>👍</reaction><reaction>🎉</reaction></reactions>
      </message>`
    )
    const aliceReact = parseXml(
      `<message xmlns="jabber:client" from="alice@example.com/web" to="bob@example.com" type="chat">
        <reactions xmlns="urn:xmpp:reactions:0" id="m-10"><reaction>👍</reaction></reactions>
      </message>`
    )
    const aliceClear = parseXml(
      `<message xmlns="jabber:client" from="alice@example.com/web" to="bob@example.com" type="chat">
        <reactions xmlns="urn:xmpp:reactions:0" id="m-10"/>
      </message>`
    )

    let list = ingestMessageElement([], original, baseCtx)
    list = ingestMessageElement(list, bobReact, baseCtx)
    list = ingestMessageElement(list, aliceReact, baseCtx)

    const summary = summarizeReactions(list[0].reactionsBySender, "alice@example.com")
    expect(summary).toEqual([
      { emoji: "👍", count: 2, senders: ["bob@example.com", "alice@example.com"], reactedByMe: true },
      { emoji: "🎉", count: 1, senders: ["bob@example.com"], reactedByMe: false },
    ])

    list = ingestMessageElement(list, aliceClear, baseCtx)
    const afterClear = summarizeReactions(list[0].reactionsBySender, "alice@example.com")
    expect(afterClear).toEqual([
      { emoji: "👍", count: 1, senders: ["bob@example.com"], reactedByMe: false },
      { emoji: "🎉", count: 1, senders: ["bob@example.com"], reactedByMe: false },
    ])
  })

  it("strips XEP-0461/0428 reply fallbacks and handles XEP-0424 retractions", () => {
    const { fullBody, fallbackEnd } = buildReplyFallback("👋 Hi there", "Sounds great!")
    const replyMsg = parseXml(
      `<message xmlns="jabber:client" id="m-20" from="bob@example.com/phone" to="alice@example.com" type="chat">
        <body>${fullBody}</body>
        <reply xmlns="urn:xmpp:reply:0" to="alice@example.com/web" id="m-1"/>
        <fallback xmlns="urn:xmpp:fallback:0" for="urn:xmpp:reply:0"><body start="0" end="${fallbackEnd}"/></fallback>
      </message>`
    )
    const retractMsg = parseXml(
      `<message xmlns="jabber:client" from="bob@example.com/phone" to="alice@example.com" type="chat">
        <retract xmlns="urn:xmpp:message-retract:1" id="m-20"/>
      </message>`
    )

    let list = ingestMessageElement([], replyMsg, baseCtx)
    expect(list[0].body).toBe("Sounds great!")
    expect(list[0].replyTo).toEqual({ id: "m-1", to: "alice@example.com/web" })

    list = ingestMessageElement(list, retractMsg, baseCtx)
    expect(list[0].retracted).toBe(true)
    expect(list[0].body).toBe("")
  })

  it("promotes XEP-0333 / XEP-0184 delivery status monotonically across earlier outgoing messages", () => {
    const m1 = parseXml(
      `<message xmlns="jabber:client" id="m-1" from="alice@example.com/web" to="bob@example.com" type="chat"><body>One</body></message>`
    )
    const m2 = parseXml(
      `<message xmlns="jabber:client" id="m-2" from="alice@example.com/web" to="bob@example.com" type="chat"><body>Two</body></message>`
    )
    let list = ingestMessageElement([], m1, { ...baseCtx, delayStamp: new Date("2026-01-01T10:00:00Z") })
    list = ingestMessageElement(list, m2, { ...baseCtx, delayStamp: new Date("2026-01-01T10:01:00Z") })

    list = applyDeliveryStatus(list, "m-2", "delivered")
    expect(list[0].deliveryStatus).toBe("sent")
    expect(list[1].deliveryStatus).toBe("delivered")

    list = applyDeliveryStatus(list, "m-2", "displayed")
    expect(list[0].deliveryStatus).toBe("displayed")
    expect(list[1].deliveryStatus).toBe("displayed")

    // Lower rank must not downgrade
    list = applyDeliveryStatus(list, "m-2", "delivered")
    expect(list[1].deliveryStatus).toBe("displayed")
  })

  it("handles XEP-0421 occupant-id corrections across nick changes, XEP-0425 moderation, XEP-0447 SFS, and XEP-0393 unstyled", () => {
    const mucCtx = {
      ownJid: "alice@example.com/web",
      archiveJid: "room@conference.example.com",
      isGroupchat: true,
      ownNick: "alice",
    }

    const msg = parseXml(
      `<message xmlns="jabber:client" id="g-1" from="room@conference.example.com/bob" type="groupchat">
        <body>*raw*</body>
        <unstyled xmlns="urn:xmpp:styling:0"/>
        <stanza-id xmlns="urn:xmpp:sid:0" by="room@conference.example.com" id="sid-1"/>
        <occupant-id xmlns="urn:xmpp:occupant-id:0" id="occ-bob"/>
        <file-sharing xmlns="urn:xmpp:sfs:0" disposition="attachment">
          <file xmlns="urn:xmpp:file:metadata:0"><name>report.pdf</name><media-type>application/pdf</media-type><size>1024</size></file>
          <sources><url-data xmlns="http://jabber.org/protocol/url-data" target="https://files.example/report.pdf"/></sources>
        </file-sharing>
      </message>`
    )

    let list = ingestMessageElement([], msg, mucCtx)
    expect(list).toHaveLength(1)
    expect(list[0].occupantId).toBe("occ-bob")
    expect(list[0].unstyled).toBe(true)
    expect(list[0].attachments?.[0]?.file.name).toBe("report.pdf")

    // Correction after Bob changed nick still succeeds because occupant-id matches
    const nickChangedEdit = parseXml(
      `<message xmlns="jabber:client" id="g-2" from="room@conference.example.com/bobby" type="groupchat">
        <body>*edited*</body>
        <replace xmlns="urn:xmpp:message-correct:0" id="g-1"/>
        <occupant-id xmlns="urn:xmpp:occupant-id:0" id="occ-bob"/>
      </message>`
    )
    list = ingestMessageElement(list, nickChangedEdit, mucCtx)
    expect(list[0].body).toBe("*edited*")
    expect(list[0].edited).toBe(true)

    // XEP-0425 moderation broadcast from bare room JID retracts message with moderator info
    const moderation = parseXml(
      `<message xmlns="jabber:client" from="room@conference.example.com" type="groupchat">
        <retract xmlns="urn:xmpp:message-retract:1" id="sid-1">
          <moderated xmlns="urn:xmpp:message-moderate:1" by="room@conference.example.com/mod"/>
          <reason>Off-topic</reason>
        </retract>
      </message>`
    )
    list = ingestMessageElement(list, moderation, mucCtx)
    expect(list[0].retracted).toBe(true)
    expect(list[0].attachments).toBeUndefined()
    expect(list[0].moderatedBy).toBe("room@conference.example.com/mod")
    expect(list[0].moderationReason).toBe("Off-topic")
  })
})
