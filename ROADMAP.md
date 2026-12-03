# Ideal Fortnight — Roadmap (Phase 3 and Beyond)

This document captures the current state of the library at the end of **Phase 2** and lays out a concrete, prioritized plan for **Phase 3 (Modern XMPP Compliance Suite)**, **Phase 4 (Architecture, Modern Auth, & E2EE)**, and **Phase 5 (Integration Testing, Docs, & Publishing)** so work can be resumed cleanly at any time.

---

## Current Baseline (End of Phase 2)

The library builds cleanly as an ES module (`dist/index.js` + `dist/index.d.ts`) via `npm run build`, passes strict TypeScript checks (`npm run typecheck`), and has **16 unit test suites / 75 passing tests** (`npm test`).

### Implemented & Verified
| Spec | Name | Implementation |
| :--- | :--- | :--- |
| **RFC 7395** | XMPP over WebSocket | `XMPPConnection` (`<open/>`, `<close/>`, inbound `<close/>`, reconnect with randomized truncated binary exponential backoff) |
| **RFC 6120** | XMPP Core | Feature detection, SASL (`SCRAM-SHA-256`, `SCRAM-SHA-1`, `PLAIN`, `X-OAUTH2`), Resource Binding, `<stream:error>` handling, IQ timeouts, mandatory inbound IQ router (`result`/`error`/`service-unavailable`) |
| **RFC 6121** | XMPP IM | `Roster` (groups, `ask`, `approved`, Roster Versioning `ver`, push sender validation, subscriptions) + `PresencePlugin` (per-resource tracking, priority/show ranking, `subscribe` listener) |
| **RFC 7622** | JID Address Format | `parseJid`, `getBareJidFromJid`, `getDomain`, `getNodeFromJid`, `getResourceFromJid` |
| **XEP-0004** | Data Forms | `buildDataForm`, `buildSubmitForm`, `parseDataForm`, `parseDataForms` |
| **XEP-0030** | Service Discovery | `DiscoPlugin` client queries + inbound `disco#info` & `disco#items` responders |
| **XEP-0045** | Multi-User Chat | `MucPlugin` (`joinRoom`, `leaveRoom`, `changeNick`, occupant/role/affiliation tracking, groupchat/private messaging, subjects, invites, XEP-0004 room config, moderation) |
| **XEP-0059** | Result Set Management | `buildRsmSet`, `parseRsmSet` |
| **XEP-0115** | Entity Capabilities | `i;octet` sorting, XEP-0128 forms, SHA-1 `ver` verification, automatic `<c/>` presence attachment, peer caps tracking |
| **XEP-0198** | Stream Management (`sm:3`) | `StreamManagementPlugin` (stanza counters, outbound unacked queue, proactive `<r/>`, `<a/>` pruning, `<resume/>` skipping bind + stanza replay, `<failed/>` fallback) |
| **XEP-0203** | Delayed Delivery | `buildDelay`, `parseDelay` (with XEP-0091 legacy fallback) |
| **XEP-0280** | Message Carbons | `CarbonsPlugin` (`enable`/`disable`, `<private/>`, XEP-0280 §9 outer `from` spoofing check) |
| **XEP-0297** | Stanza Forwarding | `buildForwarded`, `parseForwarded` |
| **XEP-0313** | Message Archive Management | `MessageArchiveManagementPlugin` (XEP-0004 filter forms `with`/`start`/`end`/`before-id`/`after-id`/`ids`, `<flip-page/>`, RSM pagination, typed `ArchivedMessage`) |

### Still Partial / Stubs Carried Forward
- **XEP-0085 (Chat States):** `src/lib/xmpp/plugins/ChatStates.ts` only sends standalone notifications (no inbound parsing, no `<active/>` attachment on chat messages, no Disco feature registration).
- **XEP-0054 (`vcard-temp`):** `src/lib/xmpp/plugins/VCardPlugin.ts` is read-only for 5 fields and `<PHOTO>` child parsing (`<TYPE>` + `<BINVAL>`) needs fixing.
- **Ejabberd MucSub (`urn:xmpp:mucsub:0`):** `src/lib/xmpp/muc/MucSubPlugin.ts` hardcodes the `messages` node and doesn't unwrap incoming `<event>` stanzas.

---

## Phase 3 — Modern XMPP Compliance Suite (XEP-0459 / XEP-0479)

Most of these modules are **already enabled** in the local Docker server config (`ejabberd-local/ejabberd.yml`), making end-to-end verification straightforward.

### 3.1 Connection Liveness & Mobile/Web Hygiene

#### 1. XEP-0199 — XMPP Ping (`urn:xmpp:ping`)
- **Why first:** WebSockets behind NATs/proxies silently go half-open; servers also ping clients and disconnect non-responders.
- **Server support:** `mod_ping` is enabled in `ejabberd.yml`.
- **Scope (`src/lib/xmpp/plugins/PingPlugin.ts`):**
  - Register an IQ `get` handler for `{ type: "get", childTagName: "ping", xmlns: Namespaces.PING }` returning `undefined` (empty `<iq type="result"/>`).
  - Register `urn:xmpp:ping` with `DiscoPlugin` when provided.
  - Provide `ping(to?: string, timeoutMs?: number): Promise<number>` (returns RTT in ms).
  - Provide optional periodic keepalive (`intervalMs`, e.g. 60s) that disconnects/triggers reconnect on consecutive timeouts.

#### 2. XEP-0352 — Client State Indication (`urn:xmpp:csi:0`)
- **Why:** Tells the server when a browser tab is hidden so it batches presence/chat-state traffic and saves bandwidth/battery.
- **Server support:** `mod_client_state` is enabled in `ejabberd.yml`.
- **Scope (`src/lib/xmpp/plugins/ClientStatePlugin.ts`):**
  - Check stream feature `<csi xmlns="urn:xmpp:csi:0"/>` via `hasFeature(connection.context.features, "csi", "urn:xmpp:csi:0")`.
  - Expose `setActive()` (`connection.sendRaw(createElement("active", { xmlns: "urn:xmpp:csi:0" }))`) and `setInactive()`.
  - Optional browser helper `bindDocumentVisibility()` hooking `document.addEventListener("visibilitychange", ...)`.

#### 3. XEP-0191 — Blocking Command (`urn:xmpp:blocking`)
- **Why:** Required by XEP-0459 Compliance Suite for spam/abuse control.
- **Server support:** `mod_blocking` is enabled in `ejabberd.yml`.
- **Scope (`src/lib/xmpp/plugins/BlockingPlugin.ts`):**
  - `getBlocklist(): Promise<string[]>` (`<iq type="get"><blocklist xmlns="urn:xmpp:blocking"/></iq>`).
  - `block(jids: string[]): Promise<void>` and `unblock(jids?: string[]): Promise<void>` (omitting `jids` unblocks all).
  - Register IQ `set` handlers for server block/unblock pushes (`<block>` / `<unblock>`), validating `from` (own bare JID or omitted), updating local state, and emitting `onBlocklistChange`.

---

### 3.2 PubSub, PEP, Bookmarks, & Avatars

#### 4. XEP-0060 (PubSub) & XEP-0163 (PEP)
- **Why:** Foundational layer for modern Bookmarks (XEP-0402), User Avatars (XEP-0084), User Nickname (XEP-0172), and OMEMO device/bundle lists (XEP-0384).
- **Server support:** `mod_pubsub` with `flat` and `pep` plugins is enabled in `ejabberd.yml`.
- **Scope (`src/lib/xmpp/pubsub/PubSubPlugin.ts`):**
  - Namespaces: `http://jabber.org/protocol/pubsub`, `http://jabber.org/protocol/pubsub#event`, `http://jabber.org/protocol/pubsub#owner`, `http://jabber.org/protocol/pubsub#publish-options`.
  - Core operations (targeting `to?: string`, where omitting `to` addresses the user's own PEP service):
    - `publish(node, itemId, payload, publishOptions?, to?)` (supports `pubsub#access_model`, `pubsub#persist_items`, `pubsub#max_items` via XEP-0004 `buildSubmitForm`).
    - `getItems(node, options?: { itemIds?: string[]; maxItems?: number; to?: string })`.
    - `retractItem(node, itemId, notify?, to?)` and `deleteNode(node, to?)`.
    - `subscribe(node, to?)`, `unsubscribe(node, to?)`, `createNode(node, config?, to?)`.
  - Inbound `<message>` listener for `<event xmlns="http://jabber.org/protocol/pubsub#event">` (`<items>` + `<retract>` + `<purge>` + `<delete>`), exposing `onEvent(node, callback)` and PEP `+notify` feature registration helper (`disco.addFeature(`${node}+notify`)`).

#### 5. XEP-0402 — PEP Native Bookmarks (`urn:xmpp:bookmarks:1`)
- **Why:** Standard way modern XMPP clients sync joined MUC rooms, nicknames, passwords, and `autojoin` across devices (replaces legacy XEP-0048).
- **Scope (`src/lib/xmpp/muc/BookmarksPlugin.ts`):**
  - Built directly on `PubSubPlugin` using PEP node `urn:xmpp:bookmarks:1` with `publish-options` (`access_model: "whitelist"`, `persist_items: true`, `max_items: "max"`).
  - Register `urn:xmpp:bookmarks:1+notify` in `DiscoPlugin`.
  - Typed `Bookmark`: `{ jid: string; name?: string; autojoin: boolean; nick?: string; password?: string }`.
  - Methods: `getBookmarks()`, `setBookmark(bookmark)`, `removeBookmark(roomJid)`, `onBookmarksChange(cb)`.
  - Optional integration with `MucPlugin` to auto-join rooms marked `autojoin: true`.

#### 6. XEP-0084 — User Avatars (`urn:xmpp:avatar:data`, `urn:xmpp:avatar:metadata`)
- **Why:** Modern PEP-based avatar system (replaces heavy vCard-temp avatars; `mod_avatar` in `ejabberd.yml` bridges both).
- **Scope (`src/lib/xmpp/plugins/AvatarPlugin.ts`):**
  - Register `urn:xmpp:avatar:metadata+notify` with `DiscoPlugin`.
  - Listen for PEP metadata updates (`id` = SHA-1 hex hash, `type`, `bytes`, `width`, `height`), fetch `urn:xmpp:avatar:data` on demand by `itemId`, cache by SHA-1 hash, and expose `publishAvatar(bytes, mimeType, dimensions)`.

---

### 3.3 File Sharing & Rich Messaging UX

#### 7. XEP-0363 — HTTP File Upload (`urn:xmpp:http:upload:0`) + XEP-0066 (OOB)
- **Why:** Standard way to send images/files in XMPP.
- **Server support:** `mod_http_upload` is already configured on `/upload` in `ejabberd.yml`.
- **Scope (`src/lib/xmpp/plugins/HttpUploadPlugin.ts`):**
  - Discover upload service JID via `DiscoPlugin` (`sendDiscoItemQuery(domain)` → find item with feature `urn:xmpp:http:upload:0`, reading `max-file-size` from its XEP-0128 data form).
  - `requestSlot(filename, size, contentType, uploadServiceJid?): Promise<{ putUrl: string; putHeaders: Record<string, string>; getUrl: string }>`.
  - `uploadFile(file: Blob | Uint8Array, filename: string, contentType: string): Promise<string>` — requests slot, performs `fetch(putUrl, { method: "PUT", headers, body })` (validating allowed headers per XEP-0363 §5: `Authorization`, `Cookie`, `Expires` + `Content-Type`), returns `getUrl`.
  - Helper `oobElement(url, desc?)` (`<x xmlns="jabber:x:oob"><url>...</url></x>`) for attaching to chat/groupchat messages.

#### 8. XEP-0359 — Unique and Stable Stanza IDs (`urn:xmpp:sid:0`)
- **Why:** Prerequisite for deduplicating live vs. carbon vs. MAM messages, Chat Markers, Message Corrections, Reactions, and Replies.
- **Scope (`src/lib/xmpp/extensions/stanzaIds.ts`):**
  - `originIdElement(id?)` (`<origin-id xmlns="urn:xmpp:sid:0" id="..."/>`).
  - `parseStanzaIds(message)` returning `{ originId?: string; stanzaIds: Array<{ id: string; by: string }> }`.
  - Note security rule (XEP-0359 §5): only trust a `<stanza-id by="..."/>` whose `by` matches the archive JID (own bare JID for 1:1, room bare JID for MUC).

#### 9. XEP-0333 — Chat Markers (`urn:xmpp:chat-markers:0`) & XEP-0184 — Delivery Receipts (`urn:xmpp:receipts`)
- **Why:** Read receipts (`displayed` / `received`) and delivery confirmations.
- **Scope (`src/lib/xmpp/plugins/ChatMarkersPlugin.ts`):**
  - Helper `markableElement()` (`<markable xmlns="urn:xmpp:chat-markers:0"/>`) attached to outgoing messages.
  - `sendMarker(to, type: "received" | "displayed" | "acknowledged", messageId, messageType?)` (including XEP-0334 `<store/>` hint for `displayed`).
  - Inbound parser & `onMarker(callback)` event; register `urn:xmpp:chat-markers:0` in `DiscoPlugin`.

#### 10. Complete XEP-0085 — Chat State Notifications (`src/lib/xmpp/plugins/ChatStates.ts`)
- **Remaining work:**
  - Add inbound chat state parsing (`parseChatState(message)` + `onChatState(cb)`).
  - Add helper `chatStateElement(state)` so outgoing messages can attach `<active xmlns="http://jabber.org/protocol/chatstates"/>`.
  - Register `http://jabber.org/protocol/chatstates` in `DiscoPlugin` and optionally avoid sending standalone chat states to peers that don't advertise XEP-0085.

#### 11. Modern Messaging Extensions (Optional / Pick as Needed)
- **XEP-0334 — Message Processing Hints** (`<no-store/>`, `<no-copy/>`, `<no-permanent-store/>`, `<store/>` under `urn:xmpp:hints`) — small helper module useful for typing indicators, markers, and E2EE.
- **XEP-0308 — Last Message Correction** (`<replace xmlns="urn:xmpp:message-correct:0" id="..."/>`) — validate sender matches original message sender.
- **XEP-0444 — Message Reactions** (`<reactions xmlns="urn:xmpp:reactions:0" id="..."><reaction>👍</reaction></reactions>`).
- **XEP-0461 — Message Replies** (`<reply xmlns="urn:xmpp:reply:0" to="..." id="..."/>` + XEP-0428 Fallback Indication).
- **XEP-0424 — Message Retraction** (`<retract xmlns="urn:xmpp:message-retract:1" id="..."/>`).

---

## Phase 4 — Client Architecture, Modern Auth, & E2EE

### 4.1 Unified `XMPPClient` Facade & Plugin Registry
Right now consumers instantiate `XMPPConnection` and wire plugins manually (`new DiscoPlugin(conn)`, `new StreamManagementPlugin(conn)`, `new CarbonsPlugin(conn, { disco })`, etc.), and each plugin manages its own `dispose()`.

- Create a high-level `XMPPClient` wrapper (keeping low-level `XMPPConnection` exported for advanced users):
  ```ts
  interface XMPPPlugin {
    readonly name: string
    readonly features?: string[] // auto-registered with DiscoPlugin
    install(client: XMPPClient): void
    dispose?(): void
  }
  ```
- Benefits:
  - Single `client.dispose()` tears down every plugin and the connection cleanly.
  - Plugins automatically advertise their XEP namespaces in `DiscoPlugin` (keeping XEP-0115 `ver` hash accurate without manual wiring).
  - Centralized typed message pipeline (live + Carbons + MUC + deduplication by XEP-0359 `origin-id`/`stanza-id`).

### 4.2 Modern Connection Discovery & Auth (Next-Gen XMPP)
- **XEP-0156 — Discovering Alternative XMPP Connection Methods:** Fetch `https://{domain}/.well-known/host-meta` (XML or JSON) to auto-discover the `urn:xmpp:alt-connections:websocket` URL from just a JID.
- **XEP-0474 — SASL SCRAM Downgrade Protection:** Verify server-advertised mechanism hash (`d=` attribute) in SCRAM server-first message to prevent MITM downgrade attacks.
- **XEP-0388 (SASL 2) + XEP-0386 (Bind 2) + XEP-0484 (FAST):** Single-round-trip authentication + resource binding + inline enabling of Carbons, Stream Management, and CSI (supported by modern ejabberd/Prosody).
- **SASL `ANONYMOUS` (RFC 4505):** Simple single-step addition to `src/lib/xmpp/auth/auth.ts` for guest/public-MUC clients.

### 4.3 End-to-End Encryption — XEP-0384 (OMEMO)
If E2EE is a future goal, the dependency chain is:
1. **Prerequisites from Phase 3:** XEP-0060/0163 (PEP), XEP-0334 (Message Processing Hints — `<store/>`), XEP-0380 (Explicit Message Encryption `<encryption xmlns="urn:xmpp:eme:0" namespace="urn:xmpp:omemo:2"/>`), and XEP-0280 (Carbons).
2. **Crypto layer:** X3DH + Double Ratchet (e.g., via a dedicated Signal/OMEMO library or WebCrypto + audited curve25519 implementation — avoid rolling custom cryptographic primitives).
3. **Storage abstraction:** Plug-in persistence interface (`OmemoStore`) for identity keys, prekeys, session ratchets, and device trust state (`IndexedDB` in browsers, file/SQLite in Node).

### 4.4 Remaining Minor Cleanups
- **XEP-0054 (`vcard-temp`):** Fix `<PHOTO>` parsing (`<TYPE>` + `<BINVAL>` children instead of concatenated `textContent`), add `setInfo()` (`iq set`), and call `detectErrors()`.
- **Ejabberd MucSub (`src/lib/xmpp/muc/MucSubPlugin.ts`):** Accept configurable `MucSubSubscriptionType[]` nodes in `subscribeToMucSub()` and add an inbound `<event xmlns="urn:xmpp:mucsub:0">` message unwrapper.
- **XEP-0092 (Software Version):** Optional IQ `get` responder for `jabber:iq:version` (name/version) and query helper.

---

## Phase 5 — Integration Testing, Testjig, Documentation, & Release

### 5.1 Live Integration Test Suite (against `ejabberd-local/`)
Unit tests cover protocol state machines thoroughly, but real-server interop catches subtle server quirks (whitespace, attribute omission, namespace handling, ejabberd module configs).
- Add an opt-in integration test script (e.g., `npm run test:e2e`) running against the Docker `ejabberd-local` setup with two test users (`alice@ideal-fortnight.example` & `bob@ideal-fortnight.example`):
  - `SCRAM-SHA-256` auth + resource bind + RFC 7395 `<close/>`.
  - Stream Management `<enable/>` → drop WebSocket → `<resume/>` → verify unacked message arrives at Bob.
  - Carbons across two Alice resources (`alice/res1` and `alice/res2`).
  - Roster add/update/groups + Roster Versioning (`ver` returning empty IQ result).
  - MAM query with `with` filter and RSM pagination.
  - MUC join, groupchat message, subject change, occupant list, room config.
  - HTTP File Upload slot request + PUT + GET (once Phase 3.3 is built).

### 5.2 Testjig Enhancements
- Wire `MucPlugin` (room list from `getRooms()`, join/leave UI, occupant sidebar, groupchat messages).
- Wire Phase 3 plugins as they land (Ping RTT button, CSI tab visibility indicator, Blocking list, file upload button).

### 5.3 Documentation & Packaging Polish
- **Rewrite `src/lib/xmpp/README.md` and root `README.md`:** Replace the outdated/aspirational examples (such as the nonexistent old API signatures) with accurate quick-start guides and working TypeScript snippets using `ideal-fortnight`'s real exports from `src/lib/index.ts`.
- **Clean up `TODO.md`:** Archive or replace with this `ROADMAP.md` (most items in `TODO.md` — Roster Versioning, Reconnection backoff, Stream Management — are now done!).
- **CI Workflow (`.github/workflows/ci.yml`):** Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` on every push/PR.
- **Biome clean pass:** Resolve remaining minor lint warnings (`noConfusingVoidType`, `noAssignInExpressions` in `parseXml.ts`, `noDoubleEquals` in `testjig`) so `npm run lint` exits `0` across all of `src/`.
- **Publish readiness:** Verify `package.json` metadata (`description`, `repository`, `keywords`, `license` — note `README.md` says MIT while `package.json` says ISC; align these with `LICENSE`), add `CHANGELOG.md`, and run `npm pack --dry-run` to inspect the published tarball.

---

## Suggested Pickup Order

If you come back to this project later and want maximum value per session:
1. **XEP-0199 (Ping)** + **XEP-0352 (CSI)** + **XEP-0191 (Blocking)** *(quick wins, immediately improves real-world stability)*
2. **XEP-0060 / XEP-0163 (PubSub / PEP)** → **XEP-0402 (PEP Bookmarks)** *(unlocks persistent MUC rooms & avatars)*
3. **XEP-0363 (HTTP File Upload)** + **XEP-0359 (Stanza IDs)** + **XEP-0333 (Chat Markers)** *(modern messaging features)*
4. **Unified `XMPPClient` facade** + **Docs rewrite** + **Live `ejabberd` integration tests**
