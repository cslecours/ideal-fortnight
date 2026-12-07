# XMPP Module Guide

All classes, helpers, and types below are exported from the package root (`@cslecours/xmpp-ws` / `src/lib/index.ts`). Every plugin extends `BaseXMPPPlugin` with idempotent `dispose()`; core plugins accept `XMPPPluginAPI` (implemented by `XMPPConnection`), while PEP plugins (`AvatarPlugin`, `BookmarksPlugin`, `MessageDisplayedSyncPlugin`, `NicknamePlugin`, `VCard4Plugin`) build on `PubSubPlugin`.

## Authentication & Stream Setup

### Supported SASL Mechanisms

- **SASL 1 (RFC 6120):** `SCRAM-SHA-256`, `SCRAM-SHA-1`, `PLAIN`, `X-OAUTH2`, and `ANONYMOUS` (RFC 4505)
- **SASL 2 (XEP-0388):** Inline Bind 2 (XEP-0386), inline Stream Management / Carbons / CSI, and FAST token authentication (XEP-0484)
- **Downgrade & Channel Binding Protection:** XEP-0474 (`d=`/`h=` verification) and XEP-0440 channel-binding parsing
- **Endpoint Discovery:** XEP-0156 (`/.well-known/host-meta` & `/.well-known/host-meta.json`) via `discoverWebSocketUrl()` or automatically when `url` is omitted in `connect()`

```ts
import { XMPPClient } from "@cslecours/xmpp-ws"

const client = new XMPPClient()

await client.connect({
  // Omit `url` to auto-discover via XEP-0156
  url: "wss://example.com:5443/ws",
  reconnect: { initialDelayMs: 1_000, maxDelayMs: 30_000 },
  auth: {
    domain: "example.com",
    authcid: "alice",
    pass: "secret",
    resource: "web",
  },
})
```

For anonymous login (RFC 4505):

```ts
await client.connect({
  url: "wss://anon.example.com:5443/ws",
  auth: { domain: "anon.example.com", anonymous: true },
})
```

## Service Discovery & Entity Capabilities (XEP-0030 / XEP-0115)

`XMPPClient` creates and manages a built-in `DiscoPlugin` at `client.disco`, automatically responding to `disco#info` / `disco#items` queries, tracking peer `<c/>` hashes, and attaching `<c/>` to outgoing available presence.

```ts
const info = await client.disco.sendDiscoInfoQuery("example.com")
const items = await client.disco.sendDiscoItemQuery("example.com")

// Ref-counted feature registration (returns an idempotent disposer)
const release = client.disco.registerFeature("urn:example:custom")
release()
```

## Roster & Presence (RFC 6121)

```ts
import { PresencePlugin, RosterPlugin, XMPPClient } from "@cslecours/xmpp-ws"

const client = new XMPPClient()
const roster = client.register("roster", new RosterPlugin(client.connection))
const presence = client.register("presence", new PresencePlugin(client.connection))

roster.onRosterPush((item, fullRoster, version) => {
  console.log("Roster push:", item, "ver:", version, "total:", fullRoster.length)
})

presence.onPresence((info) => {
  console.log("Presence update:", info.from, info.type, info.show)
})

const contacts = await roster.getRoster()
await roster.addContact("bob@example.com", "Bob", ["Friends"])
roster.requestSubscription("bob@example.com", "Hi Bob!")
presence.setPresence({ show: "chat", status: "Available" })
```

## Multi-User Chat (XEP-0045) & PEP Bookmarks (XEP-0402)

```ts
import { BookmarksPlugin, MucPlugin, PubSubPlugin, XMPPClient } from "@cslecours/xmpp-ws"

const client = new XMPPClient()
const pubsub = client.register("pubsub", new PubSubPlugin(client.connection, { disco: client.disco }))
const muc = client.register("muc", new MucPlugin(client.connection))
const bookmarks = client.register("bookmarks", new BookmarksPlugin(pubsub, { disco: client.disco, muc }))

muc.onMessage((msg) => {
  console.log(`[${msg.roomJid}] ${msg.nick}: ${msg.body}`)
})

await muc.joinRoom("lobby@conference.example.com", "alice")
muc.sendMessage("lobby@conference.example.com", "Hello room!")

await bookmarks.setBookmark({
  jid: "lobby@conference.example.com",
  name: "Lobby",
  nick: "alice",
  autojoin: true,
})
```

## Stream Management (XEP-0198) & Message Carbons (XEP-0280)

```ts
import { CarbonsPlugin, StreamManagementPlugin, XMPPClient } from "@cslecours/xmpp-ws"

const client = new XMPPClient()
const sm = client.register(
  "sm",
  new StreamManagementPlugin(client.connection, {
    resume: true,
    onResumed: ({ previd, h, replayedCount }) => {
      console.log(`Resumed ${previd} at h=${h}, replayed ${replayedCount}`)
    },
  })
)

const carbons = client.register(
  "carbons",
  new CarbonsPlugin(client.connection, {
    disco: client.disco,
    onCarbon: (carbon) => console.log("Carbon:", carbon.direction, carbon.body),
    onEnabledChange: (enabled) => console.log("Carbons enabled:", enabled),
  })
)
```

## PubSub / PEP (XEP-0060 / XEP-0163)

```ts
import { createElement, PubSubPlugin, XMPPClient } from "@cslecours/xmpp-ws"

const client = new XMPPClient()
const pubsub = client.register("pubsub", new PubSubPlugin(client.connection, { disco: client.disco }))

pubsub.onEvent("urn:example:news", (event) => {
  console.log("PubSub event:", event.type, event.items)
})

await pubsub.createNode("urn:example:news")
await pubsub.publish("urn:example:news", "item-1", createElement("entry", {}, "Hello, PubSub!"))
const items = await pubsub.getItems("urn:example:news")
```

## Message Archive Management (XEP-0313)

```ts
import { MessageArchiveManagementPlugin, XMPPClient } from "@cslecours/xmpp-ws"

const client = new XMPPClient()
const mam = client.register("mam", new MessageArchiveManagementPlugin(client.connection))

const page = await mam.query({ with: "bob@example.com", max: 50 })
console.log("Archived messages:", page.messages)

const prevParams = page.previousPageParams()
if (prevParams) {
  const olderPage = await mam.query(prevParams)
  console.log("Older messages:", olderPage.messages)
}
```

## Additional Plugins & Extensions

- **Liveness, Discovery & Hygiene:** `PingPlugin` (XEP-0199), `SoftwareVersionPlugin` (XEP-0092), `ClientStatePlugin` (XEP-0352), `PushNotificationsPlugin` (XEP-0357), `BlockingPlugin` (XEP-0191), `PresencePlugin` (`idleElement` / `parseIdle`, XEP-0319), `AdHocCommandsPlugin` (XEP-0050), `RegistrationPlugin` (XEP-0077)
- **Groupchat & Modern MUC:** `MucPlugin` (XEP-0045, XEP-0249 direct invites, XEP-0410 self-ping & auto-rejoin, XEP-0421 occupant IDs, XEP-0425 moderated retraction), `MucSubPlugin` (`urn:xmpp:mucsub:0` subscriptions & `parseMucSubEvents()`)
- **Profiles & Files:** `AvatarPlugin` (XEP-0084), `NicknamePlugin` (XEP-0172), `VCard4Plugin` (XEP-0292), `VCardPlugin` (XEP-0054 + XEP-0153 vCard Avatars), `HttpUploadPlugin` (XEP-0363 + XEP-0066 OOB), Stateless & Encrypted File Sharing (`fileSharingElement`, `parseFileSharing`, `encryptFileForEsfs`, `decryptEsfsFile`, XEP-0446/0447/0448)
- **Messaging UX:** `ChatStatesPlugin` (XEP-0085), `ChatMarkersPlugin` (XEP-0333 + XEP-0184), `MessageDisplayedSyncPlugin` (XEP-0490 MDS), Message Styling (`parseMessageStyling`, `stripMessageStyling`, `unstyledElement`, XEP-0393), Stanza IDs (`originIdElement`, `parseStanzaIds`, XEP-0359), Processing Hints (`noStoreHint`, `storeHint`, XEP-0334), Corrections (`replaceElement`, XEP-0308), Reactions (`reactionsElement`, XEP-0444), Replies & Fallbacks (`replyElement`, `fallbackElement`, XEP-0461 + XEP-0428), Retraction & Moderation (`retractElement`, `moderateMessageElement`, XEP-0424 + XEP-0425)
- **End-to-End Encryption:** `OmemoPlugin` (XEP-0384 OMEMO 2 + XEP-0420 SCE + XEP-0380 EME) with `InMemoryOmemoStore`, `SerializedOmemoStore`, `createNodeFileOmemoStore()`, and `IndexedDbOmemoStore`
- **References:** [RFC 6120](https://datatracker.ietf.org/doc/html/rfc6120), [RFC 6121](https://datatracker.ietf.org/doc/html/rfc6121), [RFC 7395](https://datatracker.ietf.org/doc/html/rfc7395), [XMPP Extensions](https://xmpp.org/extensions/)
