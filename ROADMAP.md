# Ideal Fortnight — Roadmap

This document tracks the current implementation baseline of **Ideal Fortnight** across Phases 1–4 and outlines the remaining work for **Phase 5 (Integration Testing, Polish, & Release)**.

---

## Current Baseline (Phases 1–4 Complete)

The library builds cleanly as an ES module (`dist/index.js` + `dist/index.d.ts`) via `npm run build`, passes strict TypeScript checks across library, testjig, unit tests, and E2E suite (`npm run typecheck`), passes strict Biome checks with **0 errors and 0 warnings** (`npm run lint`), and passes **47 unit test suites / 203 tests** (`npm test`).

### Implemented & Verified

| Spec | Name | Implementation |
| :--- | :--- | :--- |
| **RFC 7395** | XMPP over WebSocket | `XMPPConnection` (`<open/>`, `<close/>`, inbound `<close/>`, randomized truncated binary exponential backoff reconnect) |
| **RFC 6120** | XMPP Core | Feature detection, SASL (`SCRAM-SHA-256`, `SCRAM-SHA-1`, `PLAIN`, `X-OAUTH2`, `ANONYMOUS`), Resource Binding, `<stream:error>`, IQ timeouts, automatic IQ error detection, inbound IQ router |
| **RFC 6121** | XMPP IM | `RosterPlugin` (groups, `ask`, `approved`, Roster Versioning `ver`, §3.4 subscription pre-approval, push sender validation, subscriptions) + `PresencePlugin` (per-resource tracking, priority/show ranking, subscription listener) |
| **RFC 7622** | JID Address Format | `parseJid`, `getBareJidFromJid`, `getDomain`, `getNodeFromJid`, `getResourceFromJid` |
| **XEP-0004** | Data Forms | `buildDataForm`, `buildSubmitForm`, `parseDataForm`, `parseDataForms` |
| **XEP-0030** | Service Discovery | `DiscoPlugin` queries + inbound `disco#info`/`disco#items` responders + ref-counted `registerFeature()` |
| **XEP-0045 / 0249 / 0410 / 0421 / 0425** | Multi-User Chat & Modern MUC Extensions | `MucPlugin` (join/leave, nick change, occupant/role/affiliation tracking, groupchat/PMs, subjects, mediated & XEP-0249 direct invites, room config, moderation, XEP-0410 self-ping & auto-rejoin, XEP-0421 occupant IDs, XEP-0425 moderated retraction) + `MucSubPlugin` (`urn:xmpp:mucsub:0` subscriptions & inbound event unwrapping) |
| **XEP-0050** | Ad-Hoc Commands | `AdHocCommandsPlugin` (command discovery, multi-stage `execute`/`next`/`prev`/`complete`/`cancel` sessions with XEP-0004 forms, inbound command responders) |
| **XEP-0054 / 0153** | vcard-temp & vCard-Based Avatars | `VCardPlugin` (`retrieveInfo`, `setInfo`, `parseVCard`, `buildVCardElement`, `<PHOTO>`) + XEP-0153 `vcardUpdateElement`/`parseVCardAvatarUpdate`/`computeVCardPhotoHash` |
| **XEP-0059** | Result Set Management | `buildRsmSet`, `parseRsmSet` |
| **XEP-0060 / 0163** | PubSub & PEP | `PubSubPlugin` (`publish`, `getItems`, `retractItem`, `deleteNode`, `subscribe`, `unsubscribe`, `createNode`, event listeners, `+notify`) |
| **XEP-0077** | In-Band Registration | `RegistrationPlugin` (`getRegistrationInfo` with legacy/DataForm/OOB support, `register`, `registerWithForm`, `changePassword`, `unregister`) |
| **XEP-0084** | User Avatars | `AvatarPlugin` (PEP metadata/data publish & cached fetch, SHA-1 hashing) |
| **XEP-0085** | Chat State Notifications | `ChatStatesPlugin` (outbound with `<no-store/>`, inbound parsing, peer capability checks, Disco feature) |
| **XEP-0092** | Software Version | `SoftwareVersionPlugin` (inbound `jabber:iq:version` responder, Disco feature, `queryVersion()`) |
| **XEP-0115** | Entity Capabilities | `i;octet` sorting, XEP-0128 forms, SHA-1 `ver` verification, automatic `<c/>` presence attachment, peer caps tracking |
| **XEP-0156** | Alt Connection Discovery | `discoverAltConnections`, `discoverWebSocketUrl`, automatic fallback in `connect()` when `url` is omitted |
| **XEP-0172** | User Nickname | `NicknamePlugin` (PEP `http://jabber.org/protocol/nick` publish/fetch/clear + `+notify` updates, `nickElement`/`parseNick` stanza helpers) |
| **XEP-0184 / 0333** | Receipts & Chat Markers | `ChatMarkersPlugin` (`markable`, `received`, `displayed` + `<store/>`, `acknowledged`, auto-receipts) |
| **XEP-0191** | Blocking Command | `BlockingPlugin` (`getBlocklist`, `block`, `unblock`, server push validation) |
| **XEP-0198** | Stream Management (`sm:3`) | `StreamManagementPlugin` (stanza counters, unacked queue, proactive `<r/>`, `<a/>` pruning, `<resume/>` + replay) |
| **XEP-0199** | XMPP Ping | `PingPlugin` (inbound ping responder, `ping()` RTT measurement, periodic keepalive + abort on timeout) |
| **XEP-0203** | Delayed Delivery | `buildDelay`, `parseDelay` (with XEP-0091 legacy fallback) |
| **XEP-0280** | Message Carbons | `CarbonsPlugin` (`enable`/`disable`, `<private/>`, XEP-0280 §9 outer `from` spoofing check, reactive `onEnabledChange`) |
| **XEP-0292** | vCard4 over XMPP | `VCard4Plugin` (PEP `urn:xmpp:vcard4` + `+notify`, `buildVCard4Element`, `parseVCard4`) |
| **XEP-0297** | Stanza Forwarding | `buildForwarded`, `parseForwarded` |
| **XEP-0308 / 0424 / 0425 / 0444 / 0461 / 0428** | Rich Messaging Extensions | Last Message Correction (with XEP-0421 occupant-id check), Retraction, Moderated Retraction, Reactions, Replies + Fallback Indication |
| **XEP-0313** | Message Archive Management | `MessageArchiveManagementPlugin` (XEP-0004 filters, `<flip-page/>`, RSM pagination, typed `ArchivedMessage`) |
| **XEP-0319** | Last User Interaction in Presence | `idleElement`, `parseIdle`, `PresencePlugin` `idleSince` send/parse + Disco feature |
| **XEP-0334** | Message Processing Hints | `noStoreHint`, `noCopyHint`, `noPermanentStoreHint`, `storeHint`, `parseHints` |
| **XEP-0352** | Client State Indication | `ClientStatePlugin` (`setActive`, `setInactive`, `bindDocumentVisibility`) |
| **XEP-0357** | Push Notifications | `PushNotificationsPlugin` (`isSupported`, `enable` with `publish-options`, `disable`, `parsePushNotification`) |
| **XEP-0359** | Unique & Stable Stanza IDs | `originIdElement`, `stanzaIdElement`, `parseStanzaIds`, `getTrustedStanzaId` |
| **XEP-0363 / 0066 / 0446 / 0447 / 0448** | HTTP Upload, OOB, SFS & ESFS | `HttpUploadPlugin` (upload slot + PUT, `oobElement`/`parseOob`) + XEP-0446/0447/0448/0300 (`fileMetadataElement`, `fileSharingElement`, `parseFileSharing`, `computeFileHash`, WebCrypto AES-GCM `encryptFileForEsfs`/`decryptEsfsFile`) |
| **XEP-0380 / 0384 / 0420** | OMEMO 2 E2EE, EME & SCE | `OmemoPlugin`, `InMemoryOmemoStore`, `SerializedOmemoStore`, `createNodeFileOmemoStore`, `IndexedDbOmemoStore`, `WebCryptoOmemoEngine`, `emeElement`/`parseEme`, SCE envelopes |
| **XEP-0388 / 0386 / 0484** | SASL 2, Bind 2 & FAST | `doSasl2Auth`, `parseSasl2Feature`, inline Bind 2 / SM / Carbons / CSI, `HT-SHA-256-NONE` / `HT-SHA-1-NONE` tokens |
| **XEP-0393** | Message Styling | `parseMessageStyling`, `parseInlineStyling`, `stripMessageStyling`, `unstyledElement`/`isUnstyledMessage` |
| **XEP-0402** | PEP Native Bookmarks | `BookmarksPlugin` (`getBookmarks`, `setBookmark`, `removeBookmark`, `autojoin` integration with `MucPlugin`) |
| **XEP-0440 / 0474** | Channel Binding & SCRAM Downgrade Protection | `extractChannelBindingTypes`, `computeDowngradeProtectionHash`, automatic verification in SCRAM |
| **XEP-0490** | Message Displayed Synchronization (MDS) | `MessageDisplayedSyncPlugin` (PEP `urn:xmpp:mds:displayed:0` read-state sync across devices with `+notify` & whitelist `publish-options`) |
| **Architecture** | Unified Client & Plugin Lifecycle | `XMPPClient` (`use`, `register`, unified deduplicated message pipeline, `dispose`), `BaseXMPPPlugin`, `ListenerSet` |

---

## Phase 5 — Integration Testing, Polish, & Release

### 5.1 Live Integration Test Suite (Implemented)
An opt-in live E2E suite (`npm run test:e2e`, configured via `vitest.e2e.config.ts` and `src/e2e/xmpp.e2e.ts`, and automated in CI via `.github/workflows/e2e.yml`) tests real-server interoperability against `ejabberd-local/` (see `ejabberd-local/GETTING-STARTED.md` and `ejabberd-local/register-test-users.sh`):
- `SCRAM-SHA-256` auth + resource bind + Ping RTT + Software Version + RFC 7395 `<close/>`.
- Stream Management `<enable/>` → abrupt WebSocket drop (`abort()`) → `<resume/>` → verify unacked message delivery to Bob.
- Sent and received Message Carbons across two Alice resources.
- Roster add/groups/push/remove + Roster Versioning (`ver` returning empty IQ result).
- MAM query with `with` filter and RSM pagination.
- MUC join, instant room, config form, subject change, occupant tracking, groupchat messaging, PEP Bookmarks sync, and room destroy.
- HTTP File Upload service discovery, slot request, PUT upload, and GET verification.

### 5.2 Remaining Future Enhancements
- **Signal Double Ratchet Wire Interop Engine:** Optional `OmemoCryptoEngine` adapter wrapping a third-party Signal/Double Ratchet library for interop with Conversations/Gajim/Dino.
- **npm Release:** Publish the verified package tarball (`npm pack --dry-run` verified cleanly) and tag `v1.0.0` / `v1.1.0`.
