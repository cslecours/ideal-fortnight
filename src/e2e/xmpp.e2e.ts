import { beforeAll, describe, expect, it } from "vitest"
import {
  BookmarksPlugin,
  type CarbonMessage,
  CarbonsPlugin,
  type ClientMessage,
  HttpUploadPlugin,
  MessageArchiveManagementPlugin,
  type MucMessage,
  MucPlugin,
  PingPlugin,
  PresencePlugin,
  PubSubPlugin,
  RosterPlugin,
  type RosterPushItem,
  SoftwareVersionPlugin,
  StreamManagementPlugin,
  XMPPConnectionState,
} from "../lib/index"
import { connectAccount, ensureTestUsers, loadE2EConfig, sleep, waitFor } from "./helpers"

const config = loadE2EConfig()

describe("Live XMPP Integration Suite (ejabberd-local)", () => {
  beforeAll(async () => {
    await ensureTestUsers(config)
  })

  it("authenticates (SCRAM-SHA-256), binds resource, pings server, queries software version, and closes stream cleanly", async () => {
    let ping!: PingPlugin
    let sv!: SoftwareVersionPlugin
    const states: XMPPConnectionState[] = []

    const alice = await connectAccount(config, config.alice, "e2e-core", {
      sasl2: false,
      beforeConnect: (client) => {
        client.onConnectionStatusChange((s) => states.push(s))
        ping = client.register("ping", new PingPlugin(client.connection, { disco: client.disco }))
        sv = client.register("version", new SoftwareVersionPlugin(client.connection, { disco: client.disco }))
      },
    })

    try {
      expect(alice.jid).toBeDefined()
      expect(alice.jid?.startsWith(`${config.alice.bareJid}/`)).toBe(true)

      // XEP-0199 Ping RTT
      const rttMs = await ping.ping(config.domain)
      expect(rttMs).toBeGreaterThanOrEqual(0)

      // XEP-0092 Server Software Version
      const version = await sv.queryVersion(config.domain)
      expect(version.name.length).toBeGreaterThan(0)
      expect(version.version.length).toBeGreaterThan(0)

      // RFC 7395 <close/>
      await alice.disconnect()
      await waitFor(() => states.includes(XMPPConnectionState.Disconnected), 5_000, 50, "Disconnected state")
    } finally {
      await alice.dispose()
    }
  })

  it("enables Stream Management (XEP-0198), survives abrupt WebSocket drop via <resume/>, and delivers unacked messages", async () => {
    const bobMessages: ClientMessage[] = []
    let bobPresence!: PresencePlugin
    const bob = await connectAccount(config, config.bob, "e2e-sm-bob", {
      sasl2: false,
      beforeConnect: (client) => {
        bobPresence = client.register("presence", new PresencePlugin(client.connection))
        client.onMessage((msg) => bobMessages.push(msg))
      },
    })
    bobPresence.setPresence({ show: "chat" })

    let sm!: StreamManagementPlugin
    let resumedInfo: { previd: string; h: number; replayedCount: number } | undefined
    const aliceStates: XMPPConnectionState[] = []

    const alice = await connectAccount(config, config.alice, "e2e-sm-alice", {
      sasl2: false,
      reconnect: { initialDelayMs: 250, maxDelayMs: 1_000, maxAttempts: 5 },
      beforeConnect: (client) => {
        client.onConnectionStatusChange((s) => aliceStates.push(s))
        sm = client.register(
          "sm",
          new StreamManagementPlugin(client.connection, {
            resume: true,
            requestAckThreshold: 100,
            onResumed: (info) => {
              resumedInfo = info
            },
          })
        )
      },
    })

    try {
      await waitFor(() => sm.context.enabled && sm.context.resume && Boolean(sm.context.id), 5_000, 50, "SM enabled")
      const originalSmId = sm.context.id

      const marker = `e2e-sm-replay-${crypto.randomUUID()}`
      alice.sendChatMessage(config.bob.bareJid, marker)
      alice.connection.abort()

      const resumed = await waitFor(
        () => resumedInfo,
        10_000,
        50,
        () => `SM resumed (states=${aliceStates.join("->")}, sm=${JSON.stringify(sm.context)})`
      )
      expect(resumed.previd).toBe(originalSmId)
      expect(sm.context.enabled).toBe(true)

      const delivered = await waitFor(() => bobMessages.find((m) => m.body === marker), 10_000, 50, "replayed message delivered to Bob")
      expect(delivered.body).toBe(marker)
    } finally {
      await alice.dispose()
      await bob.dispose()
    }
  })

  it("synchronizes sent and received Message Carbons (XEP-0280) across two Alice resources", async () => {
    let carbons1!: CarbonsPlugin
    let carbons2!: CarbonsPlugin
    const alice2Carbons: CarbonMessage[] = []

    const alice1 = await connectAccount(config, config.alice, "e2e-carb-1", {
      beforeConnect: (client) => {
        carbons1 = client.register("carbons", new CarbonsPlugin(client.connection, { disco: client.disco }))
        client.register("presence", new PresencePlugin(client.connection))
      },
    })
    const alice2 = await connectAccount(config, config.alice, "e2e-carb-2", {
      beforeConnect: (client) => {
        carbons2 = client.register(
          "carbons",
          new CarbonsPlugin(client.connection, {
            disco: client.disco,
            onCarbon: (carbon) => alice2Carbons.push(carbon),
          })
        )
        client.register("presence", new PresencePlugin(client.connection))
      },
    })
    const bob = await connectAccount(config, config.bob, "e2e-carb-bob", {
      beforeConnect: (client) => {
        client.register("presence", new PresencePlugin(client.connection))
      },
    })

    try {
      alice1.sendPresence()
      alice2.sendPresence()
      bob.sendPresence()

      await waitFor(() => carbons1.enabled && carbons2.enabled, 5_000, 50, "Carbons enabled on both Alice resources")

      // 1. Sent carbon: alice1 -> bob should carbon-copy to alice2 as "sent"
      const sentMarker = `e2e-carbon-sent-${crypto.randomUUID()}`
      alice1.sendChatMessage(config.bob.bareJid, sentMarker)

      const sentCarbon = await waitFor(
        () => alice2Carbons.find((c) => c.direction === "sent" && c.body === sentMarker),
        8_000,
        50,
        "sent carbon on alice2"
      )
      expect(sentCarbon.body).toBe(sentMarker)

      // 2. Received carbon: bob -> alice1 full JID should carbon-copy to alice2 as "received"
      const recvMarker = `e2e-carbon-recv-${crypto.randomUUID()}`
      bob.sendChatMessage(alice1.jid ?? config.alice.bareJid, recvMarker)

      const recvCarbon = await waitFor(
        () => alice2Carbons.find((c) => c.direction === "received" && c.body === recvMarker),
        8_000,
        50,
        "received carbon on alice2"
      )
      expect(recvCarbon.body).toBe(recvMarker)
    } finally {
      await alice1.dispose()
      await alice2.dispose()
      await bob.dispose()
    }
  })

  it("manages Roster groups, receives roster pushes, and preserves cached roster with Roster Versioning (RFC 6121)", async () => {
    let roster!: RosterPlugin
    const pushes: RosterPushItem[] = []

    const alice = await connectAccount(config, config.alice, "e2e-roster", {
      beforeConnect: (client) => {
        roster = client.register("roster", new RosterPlugin(client.connection))
        roster.onRosterPush((item) => pushes.push(item))
      },
    })

    try {
      expect(roster.supportsVersioning()).toBe(true)

      await roster.getRoster()
      await roster.addContact(config.bob.bareJid, "Bob E2E", ["E2E", "Friends"])

      const push = await waitFor(
        () => pushes.find((p) => p.jid === config.bob.bareJid && p.name === "Bob E2E"),
        5_000,
        50,
        "roster push for Bob"
      )
      expect(push.groups).toEqual(expect.arrayContaining(["E2E", "Friends"]))

      const fetched1 = await roster.getRoster()
      expect(roster.version).toBeDefined()
      const bobItem1 = fetched1.find((i) => i.jid === config.bob.bareJid)
      expect(bobItem1).toBeDefined()
      expect(bobItem1?.groups).toEqual(expect.arrayContaining(["E2E", "Friends"]))

      // Second fetch sends current `ver`; ejabberd replies with empty <iq type="result"/> (RFC 6121 §2.6.3)
      const fetched2 = await roster.getRoster()
      expect(fetched2.find((i) => i.jid === config.bob.bareJid)?.name).toBe("Bob E2E")

      await roster.removeContact(config.bob.bareJid)
      await waitFor(() => pushes.find((p) => p.jid === config.bob.bareJid && p.subscription === "remove"), 5_000, 50, "roster remove push")
    } finally {
      await alice.dispose()
    }
  })

  it("queries Message Archive Management (XEP-0313) with `with` filter and RSM pagination", async () => {
    let mam!: MessageArchiveManagementPlugin
    const bobReceived: ClientMessage[] = []

    const alice = await connectAccount(config, config.alice, "e2e-mam-alice", {
      beforeConnect: (client) => {
        mam = client.register("mam", new MessageArchiveManagementPlugin(client.connection))
      },
    })
    const bob = await connectAccount(config, config.bob, "e2e-mam-bob", {
      beforeConnect: (client) => {
        client.onMessage((msg) => bobReceived.push(msg))
      },
    })

    try {
      alice.sendPresence()
      bob.sendPresence()

      const runId = crypto.randomUUID().slice(0, 8)
      const markers = [`e2e-mam-${runId}-1`, `e2e-mam-${runId}-2`, `e2e-mam-${runId}-3`]
      for (const marker of markers) {
        alice.sendChatMessage(config.bob.bareJid, marker)
        await sleep(50)
      }

      await waitFor(
        () => markers.every((m) => bobReceived.some((r) => r.body === m)),
        8_000,
        50,
        "all 3 MAM test messages delivered to Bob"
      )

      const page1 = await mam.query({ with: config.bob.bareJid, max: 2 })
      expect(page1.messages).toHaveLength(2)

      const prevParams = page1.previousPageParams()
      expect(prevParams).not.toBe(false)
      if (!prevParams) {
        throw new Error("Expected previousPageParams to be available for 3+ archived messages")
      }

      const page2 = await mam.query(prevParams)
      const allBodies = [...page1.messages, ...page2.messages].map((m) => m.body)
      for (const marker of markers) {
        expect(allBodies).toContain(marker)
      }
    } finally {
      await alice.dispose()
      await bob.dispose()
    }
  })

  it("runs MUC (XEP-0045) lifecycle (join, config, subject, occupants, groupchat) and PEP Bookmarks (XEP-0402)", async () => {
    let mucAlice!: MucPlugin
    let pubsubAlice!: PubSubPlugin
    let bookmarks!: BookmarksPlugin
    let mucBob!: MucPlugin
    const bobRoomMessages: MucMessage[] = []

    const alice = await connectAccount(config, config.alice, "e2e-muc-alice", {
      beforeConnect: (client) => {
        mucAlice = client.register("muc", new MucPlugin(client.connection, { mucDomain: config.mucDomain }))
        pubsubAlice = client.register("pubsub", new PubSubPlugin(client.connection, { disco: client.disco }))
        bookmarks = client.register("bookmarks", new BookmarksPlugin(pubsubAlice, { disco: client.disco, muc: mucAlice }))
      },
    })
    const bob = await connectAccount(config, config.bob, "e2e-muc-bob", {
      beforeConnect: (client) => {
        mucBob = client.register("muc", new MucPlugin(client.connection, { mucDomain: config.mucDomain }))
        mucBob.onMessage((msg) => bobRoomMessages.push(msg))
      },
    })

    const roomJid = `e2e-${crypto.randomUUID().slice(0, 8)}@${config.mucDomain}`
    try {
      await mucAlice.joinRoom(roomJid, "alice")
      await mucAlice.createInstantRoom(roomJid)

      const configForm = await mucAlice.getRoomConfigForm(roomJid)
      expect(configForm).toBeDefined()
      await mucAlice.configureRoom(roomJid, { "muc#roomconfig_roomname": "Ideal Fortnight E2E" })

      const subject = `E2E Topic ${crypto.randomUUID().slice(0, 6)}`
      mucAlice.setSubject(roomJid, subject)

      await mucBob.joinRoom(roomJid, "bob")
      await waitFor(
        () => {
          const room = mucAlice.getRoom(roomJid)
          return room?.occupants.has("alice") && room.occupants.has("bob")
        },
        6_000,
        50,
        "both occupants visible in MUC room"
      )

      const groupMsg = `e2e-groupchat-${crypto.randomUUID()}`
      mucAlice.sendMessage(roomJid, groupMsg)

      const received = await waitFor(
        () => bobRoomMessages.find((m) => m.roomJid === roomJid && m.body === groupMsg),
        6_000,
        50,
        "groupchat message received by Bob"
      )
      expect(received.nick).toBe("alice")

      // PEP Native Bookmarks (XEP-0402)
      await bookmarks.setBookmark({ jid: roomJid, name: "E2E Room", nick: "alice", autojoin: true })
      const savedBookmarks = await bookmarks.getBookmarks()
      const entry = savedBookmarks.find((b) => b.jid === roomJid)
      expect(entry).toMatchObject({ jid: roomJid, name: "E2E Room", nick: "alice", autojoin: true })

      await bookmarks.removeBookmark(roomJid)
      await mucBob.leaveRoom(roomJid)
      await mucAlice.destroyRoom(roomJid, "E2E cleanup")
    } finally {
      await alice.dispose()
      await bob.dispose()
    }
  })

  it("discovers HTTP File Upload (XEP-0363), requests a slot, PUTs a file, and GETs the uploaded bytes", async () => {
    let upload!: HttpUploadPlugin

    const alice = await connectAccount(config, config.alice, "e2e-upload", {
      beforeConnect: (client) => {
        upload = client.register("http-upload", new HttpUploadPlugin(client.connection, { disco: client.disco }))
      },
    })

    try {
      const service = await upload.discoverUploadService()
      expect(service?.jid).toBeDefined()

      const payloadText = `ideal-fortnight-e2e-upload-${crypto.randomUUID()}`
      const bytes = new TextEncoder().encode(payloadText)
      const getUrl = await upload.uploadFile(bytes, "e2e-test.txt", "text/plain")
      expect(getUrl).toMatch(/^https?:\/\//)

      const response = await fetch(getUrl)
      expect(response.ok).toBe(true)
      expect(await response.text()).toBe(payloadText)
    } finally {
      await alice.dispose()
    }
  })
})
