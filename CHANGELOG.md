# Changelog

All notable changes to **`@cslecours/xmpp-ws`** (Ideal Fortnight) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0](https://github.com/cslecours/ideal-fortnight/compare/v1.0.0...v1.1.0) (2026-12-07)


### Features

* add GitHub Actions workflow for release and publish process, update package configuration, and enhance documentation ([e3fa292](https://github.com/cslecours/ideal-fortnight/commit/e3fa292e09f6fc743dfd267431b69e00277f9905))

## [1.0.0] - 2026-12-07

Initial public npm release as `@cslecours/xmpp-ws`.

### Added
- **XMPP over WebSocket Core (RFC 7395 / RFC 6120 / RFC 6121 / RFC 7622):** `XMPPClient` facade, `XMPPConnection` transport with exponential backoff reconnect and immediate transport abort (`abort()`), SASL 1 (`SCRAM-SHA-256`, `SCRAM-SHA-1`, `PLAIN`, `X-OAUTH2`, `ANONYMOUS`), JID utilities, `RosterPlugin` (with Roster Versioning and RFC 6121 §3.4 subscription pre-approval), and `PresencePlugin`.
- **Service Discovery, MUC & Messaging Core:** Service Discovery (`DiscoPlugin`, XEP-0030) with ref-counted `registerFeature()`, Entity Capabilities (XEP-0115), Multi-User Chat (`MucPlugin`, XEP-0045), MucSub (`MucSubPlugin` + `parseMucSubEvents()`, `urn:xmpp:mucsub:0`), Stream Management (`StreamManagementPlugin`, XEP-0198), Message Carbons (`CarbonsPlugin`, XEP-0280), and Message Archive Management (`MessageArchiveManagementPlugin`, XEP-0313).
- **Modern XMPP Compliance & Auth:** XEP-0156 alt-connection discovery, XEP-0388 SASL 2 / XEP-0386 Bind 2 / XEP-0484 FAST, XEP-0440 channel binding, XEP-0474 SCRAM downgrade protection, XEP-0092 Software Version (`SoftwareVersionPlugin`), XEP-0199 Ping, XEP-0352 CSI, XEP-0191 Blocking, XEP-0060/0163 PubSub & PEP, XEP-0402 Bookmarks, XEP-0084 Avatars, XEP-0054 vCard read/write, XEP-0363/0066 HTTP File Upload, XEP-0359 Stanza IDs, XEP-0333/0184 Chat Markers & Receipts, XEP-0085 Chat States, XEP-0334 Hints, and XEP-0308/0424/0444/0461/0428 messaging extensions.
- **OMEMO 2 End-to-End Encryption:** `OmemoPlugin` (XEP-0384 OMEMO 2 + XEP-0380 EME + XEP-0420 SCE), `WebCryptoOmemoEngine`, and persistence adapters (`InMemoryOmemoStore`, `SerializedOmemoStore`, `createNodeFileOmemoStore()`, and browser `IndexedDbOmemoStore`).
- **Core Library Abstractions:** `BaseXMPPPlugin` with idempotent `dispose()`, `ListenerSet` with error reporting, `XMPPClient.register()`, and direct-child XML helpers (`getChildElements`, `findChildElement`, `getChildText`).
- **Packaging, E2E Suite & CI/CD:** ESM bundle + NodeNext-compatible `.d.ts` declarations, opt-in live E2E integration suite (`npm run test:e2e`, `.github/workflows/e2e.yml`), and GitHub Actions npm release workflow (`.github/workflows/publish.yml`).
