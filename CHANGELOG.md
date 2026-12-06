# Changelog

All notable changes to **Ideal Fortnight** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Live E2E Integration Suite & CI Workflow:** Opt-in real-server test suite (`npm run test:e2e`, `vitest.e2e.config.ts`, `src/e2e/`, `ejabberd-local/register-test-users.sh`) and GitHub Actions workflow (`.github/workflows/e2e.yml`).
- **Transport Abort API:** Immediate WebSocket abandonment via `Websocket.abort()`, `XMPPConnection.abort()`, and `XMPPClient.abort()` (enabling clean Stream Management resumption after abrupt drops/keepalive timeouts).
- **XEP-0092 (Software Version):** `SoftwareVersionPlugin` with inbound `jabber:iq:version` responder, Disco feature registration, and `queryVersion()` helper.
- **RFC 6121 §3.4 (Subscription Pre-Approval):** `RosterPlugin.supportsPreApproval()` and `RosterPlugin.preApproveSubscription(jid)`.
- **MucSub Inbound Events:** `parseMucSubEvents()` and `MucSubPlugin.onEvent()` unwrapping `urn:xmpp:mucsub:nodes:*` events, plus configurable `MucSubSubscriptionType[]` subscriptions and optional `MucSubPluginOptions`.
- **OMEMO 2 Persistence Adapters:** `SerializedOmemoStore`, `createNodeFileOmemoStore(filePath)`, and browser `IndexedDbOmemoStore`.
- **Core Library Abstractions:** `BaseXMPPPlugin`, `ListenerSet`, ref-counted `DiscoPlugin.registerFeature()`, `XMPPClient.register()`, and direct-child XML helpers (`getChildElements`, `findChildElement`, `getChildText`).
- **Modern XMPP Compliance & Auth (Phases 3–4):** `XMPPClient` facade, XEP-0156 alt-connection discovery, XEP-0388 SASL 2 / XEP-0386 Bind 2 / XEP-0484 FAST, XEP-0440 channel binding, XEP-0474 SCRAM downgrade protection, RFC 4505 SASL `ANONYMOUS`, XEP-0384 OMEMO 2 + XEP-0380 EME + XEP-0420 SCE, XEP-0199 Ping, XEP-0352 CSI, XEP-0191 Blocking, XEP-0060/0163 PubSub/PEP, XEP-0402 Bookmarks, XEP-0084 Avatars, XEP-0363/0066 HTTP File Upload, XEP-0359 Stanza IDs, XEP-0333/0184 Chat Markers & Receipts, XEP-0085 Chat States, XEP-0334 Hints, XEP-0308/0424/0444/0461/0428 messaging extensions, and XEP-0054 vCard write support.

### Changed
- `XMPPConnection.sendIq()` now rejects automatically with `StanzaError` on `<iq type="error"/>`.
- All 20 plugins extend `BaseXMPPPlugin` with idempotent `dispose()` and ref-counted Disco cleanup (18 accept `XMPPPluginAPI` directly; PEP plugins `AvatarPlugin` and `BookmarksPlugin` build on `PubSubPlugin`).
- Standardized plugin filenames and class names (`RosterPlugin`, `VCardPlugin`, `CarbonsPlugin`, `ChatStatesPlugin`, `MessageArchiveManagementPlugin`, `StreamManagementPlugin`, `DiscoPlugin`, `PresencePlugin`, `PubSubPlugin`), retaining backwards-compatible `@deprecated` aliases (`Roster`, `VCardTempPlugin`, `withCarbons`, `withStreamManagement`, `SM_NAMESPACE`, `StreamManagementOptions`, `QueryOptions`, `QueryResult`).
- Enforced strict `npm run lint` (Biome) and full `tsconfig` + `tsconfig.build` typechecking in CI.

### Fixed
- `XMPPClient.dispose()` now sends `<close/>` and closes the underlying WebSocket before unsubscribing, `XMPPClient.getPlugin()` returns registered plugin instances directly, and `XMPPClient.classifyMessage()` skips direct `urn:xmpp:mucsub:0` event wrappers.
- Fixed `IndexedDbOmemoStore.close()`, transient load/open rejection recovery, serialized concurrent saves in `SerializedOmemoStore`, and browser XML serialization in `parseSceEnvelope()`.
- Fixed SASL 2 inline `smResumed` reconciliation in `StreamManagementPlugin`, inline `csiInactive` handling in `ClientStatePlugin`, `PubSubPlugin.registerNotifyFeature()` cleanup on `dispose()`, and `XMPPConnection.sendAsync()` hanging on transport close/abort.
- Fixed multi-listener `RosterPlugin.onRosterPush()` drops and direct-child XML parsing (`<body>`, `<error>`, `<fin>`, `<bind><jid>`, disco `<query>` items, and PubSub IQ responses).
- Fixed `.gitattributes` LF rule (`* text=auto eol=lf`), MIT license alignment in `package.json`, and `ejabberd-local` HTTP Upload CORS / script portability.

## [1.0.0] - Baseline (Pre-release)

### Added
- Initial XMPP over WebSocket (RFC 7395) client library with RFC 6120/6121 core support, Service Discovery (XEP-0030), Entity Capabilities (XEP-0115), Multi-User Chat (XEP-0045), Stream Management (XEP-0198), Message Carbons (XEP-0280), and Message Archive Management (XEP-0313).
