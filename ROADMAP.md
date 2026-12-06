# Ideal Fortnight — Roadmap

This document tracks the current implementation baseline of **Ideal Fortnight** across Phases 1–4 and outlines the remaining work for **Phase 5 (Integration Testing, Polish, & Release)**.

---

## Current Baseline (Phases 1–4 Complete)

The library builds cleanly as an ES module (`dist/index.js` + `dist/index.d.ts`) via `npm run build`, passes strict TypeScript checks across library, testjig, and unit tests (`npm run typecheck`), has **0 Biome lint errors**, and passes **35 unit test suites / 154 tests** (`npm test`).

### Implemented & Verified

| Spec | Name | Implementation |
| :--- | :--- | :--- |
| **RFC 7395** | XMPP over WebSocket | `XMPPConnection` (`<open/>`, `<close/>`, inbound `<close/>`, randomized truncated binary exponential backoff reconnect) |
| **RFC 6120** | XMPP Core | Feature detection, SASL (`SCRAM-SHA-256`, `SCRAM-SHA-1`, `PLAIN`, `X-OAUTH2`, `ANONYMOUS`), Resource Binding, `<stream:error>`, IQ timeouts, automatic IQ error detection, inbound IQ router |
| **RFC 6121** | XMPP IM | `RosterPlugin` (groups, `ask`, `approved`, Roster Versioning `ver`, push sender validation, subscriptions) + `PresencePlugin` (per-resource tracking, priority/show ranking, subscription listener) |
| **RFC 7622** | JID Address Format | `parseJid`, `getBareJidFromJid`, `getDomain`, `getNodeFromJid`, `getResourceFromJid` |
| **XEP-0004** | Data Forms | `buildDataForm`, `buildSubmitForm`, `parseDataForm`, `parseDataForms` |
| **XEP-0030** | Service Discovery | `DiscoPlugin` queries + inbound `disco#info`/`disco#items` responders + ref-counted `registerFeature()` |
| **XEP-0045** | Multi-User Chat | `MucPlugin` (join/leave, nick change, occupant/role/affiliation tracking, groupchat/PMs, subjects, invites, room config, moderation) + `MucSubPlugin` (`urn:xmpp:mucsub:0`) |
| **XEP-0054** | vcard-temp | `VCardPlugin` (`retrieveInfo`, `setInfo`, `parseVCard`, `buildVCardElement`, `<PHOTO>` `<TYPE>`/`<BINVAL>`/`<EXTVAL>`) |
| **XEP-0059** | Result Set Management | `buildRsmSet`, `parseRsmSet` |
| **XEP-0060 / 0163** | PubSub & PEP | `PubSubPlugin` (`publish`, `getItems`, `retractItem`, `deleteNode`, `subscribe`, `unsubscribe`, `createNode`, event listeners, `+notify`) |
| **XEP-0084** | User Avatars | `AvatarPlugin` (PEP metadata/data publish & cached fetch, SHA-1 hashing) |
| **XEP-0085** | Chat State Notifications | `ChatStatesPlugin` (outbound with `<no-store/>`, inbound parsing, peer capability checks, Disco feature) |
| **XEP-0115** | Entity Capabilities | `i;octet` sorting, XEP-0128 forms, SHA-1 `ver` verification, automatic `<c/>` presence attachment, peer caps tracking |
| **XEP-0156** | Alt Connection Discovery | `discoverAltConnections`, `discoverWebSocketUrl`, automatic fallback in `connect()` when `url` is omitted |
| **XEP-0184 / 0333** | Receipts & Chat Markers | `ChatMarkersPlugin` (`markable`, `received`, `displayed` + `<store/>`, `acknowledged`, auto-receipts) |
| **XEP-0191** | Blocking Command | `BlockingPlugin` (`getBlocklist`, `block`, `unblock`, server push validation) |
| **XEP-0198** | Stream Management (`sm:3`) | `StreamManagementPlugin` (stanza counters, unacked queue, proactive `<r/>`, `<a/>` pruning, `<resume/>` + replay) |
| **XEP-0199** | XMPP Ping | `PingPlugin` (inbound ping responder, `ping()` RTT measurement, periodic keepalive + abort on timeout) |
| **XEP-0203** | Delayed Delivery | `buildDelay`, `parseDelay` (with XEP-0091 legacy fallback) |
| **XEP-0280** | Message Carbons | `CarbonsPlugin` (`enable`/`disable`, `<private/>`, XEP-0280 §9 outer `from` spoofing check, reactive `onEnabledChange`) |
| **XEP-0297** | Stanza Forwarding | `buildForwarded`, `parseForwarded` |
| **XEP-0308 / 0424 / 0444 / 0461 / 0428** | Rich Messaging Extensions | Last Message Correction, Retraction, Reactions, Replies + Fallback Indication |
| **XEP-0313** | Message Archive Management | `MessageArchiveManagementPlugin` (XEP-0004 filters, `<flip-page/>`, RSM pagination, typed `ArchivedMessage`) |
| **XEP-0334** | Message Processing Hints | `noStoreHint`, `noCopyHint`, `noPermanentStoreHint`, `storeHint`, `parseHints` |
| **XEP-0352** | Client State Indication | `ClientStatePlugin` (`setActive`, `setInactive`, `bindDocumentVisibility`) |
| **XEP-0359** | Unique & Stable Stanza IDs | `originIdElement`, `stanzaIdElement`, `parseStanzaIds`, `getTrustedStanzaId` |
| **XEP-0363 / 0066** | HTTP File Upload & OOB | `HttpUploadPlugin` (upload service discovery, slot request, header sanitization, PUT upload, `oobElement`/`parseOob`) |
| **XEP-0380 / 0384 / 0420** | OMEMO 2 E2EE, EME & SCE | `OmemoPlugin`, `InMemoryOmemoStore`, `WebCryptoOmemoEngine`, `emeElement`/`parseEme`, SCE envelopes |
| **XEP-0388 / 0386 / 0484** | SASL 2, Bind 2 & FAST | `doSasl2Auth`, `parseSasl2Feature`, inline Bind 2 / SM / Carbons / CSI, `HT-SHA-256-NONE` / `HT-SHA-1-NONE` tokens |
| **XEP-0402** | PEP Native Bookmarks | `BookmarksPlugin` (`getBookmarks`, `setBookmark`, `removeBookmark`, `autojoin` integration with `MucPlugin`) |
| **XEP-0440 / 0474** | Channel Binding & SCRAM Downgrade Protection | `extractChannelBindingTypes`, `computeDowngradeProtectionHash`, automatic verification in SCRAM |
| **Architecture** | Unified Client & Plugin Lifecycle | `XMPPClient` (`use`, `register`, unified deduplicated message pipeline, `dispose`), `BaseXMPPPlugin`, `ListenerSet` |

---

## Phase 5 — Integration Testing, Polish, & Release

### 5.1 Live Integration Test Suite (against `ejabberd-local/`)
Unit tests verify protocol state machines thoroughly, while real-server E2E tests catch interop quirks (whitespace, attribute omission, namespace handling, ejabberd module configs):
- Add an opt-in integration test script (e.g., `npm run test:e2e`) running against the `ejabberd-local` container with two test accounts (`alice@ideal-fortnight.example` & `bob@ideal-fortnight.example`):
  - `SCRAM-SHA-256` auth + resource bind + RFC 7395 `<close/>`.
  - Stream Management `<enable/>` → drop WebSocket → `<resume/>` → verify unacked message replay.
  - Carbons across two Alice resources.
  - Roster add/update/groups + Roster Versioning (`ver` returning empty IQ result).
  - MAM query with `with` filter and RSM pagination.
  - MUC join, groupchat message, subject change, occupant list, room config, and PEP Bookmarks sync.
  - HTTP File Upload slot request + PUT + GET.

### 5.2 Minor Protocol Additions
- **XEP-0092 (Software Version):** Optional IQ `get` responder for `jabber:iq:version` (name/version) and query helper.
- **RFC 6121 §3.4 (Subscription Pre-Approval):** Detect `<sub xmlns="urn:xmpp:features:pre-approval"/>` and expose pre-approval helper on `RosterPlugin`.
- **MucSub Inbound Event Unwrapper:** Add an inbound `<event xmlns="urn:xmpp:mucsub:0">` message listener on `MucSubPlugin`.
- **OMEMO Persistence & Wire Interop:** Provide browser (`IndexedDB`) / Node storage adapters for `OmemoStore` and an optional Signal Double Ratchet engine adapter.

### 5.3 CI, Formatting, & Publishing Polish
- Normalize working-tree line endings (`git add --renormalize .`) and clear the remaining Biome warnings (`noConfusingVoidType`, `useOptionalChain`), then remove `continue-on-error: true` from `.github/workflows/ci.yml`.
- Complete `package.json` publishing metadata (`repository`, `keywords`, `homepage`), add `CHANGELOG.md`, and inspect the package tarball with `npm pack --dry-run`.
