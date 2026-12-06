# TODO

Most core RFC 6120/6121/7395 and Phase 3–4 XEP items (Roster groups & versioning, reconnection backoff, Stream Management, Carbons, MAM, MUC, PubSub/PEP, Bookmarks, Avatars, HTTP Upload, SASL 2 / Bind 2 / FAST, OMEMO 2) are now implemented. See [ROADMAP.md](ROADMAP.md) for the full feature matrix.

## Remaining Items

- [ ] **Live E2E integration test suite** (`npm run test:e2e`) against `ejabberd-local/`
- [ ] **RFC 6121 §3.4 Subscription Pre-Approval** (`<sub xmlns="urn:xmpp:features:pre-approval"/>`)
- [ ] **XEP-0092 Software Version** (`jabber:iq:version` responder & query helper)
- [ ] **MucSub inbound `<event xmlns="urn:xmpp:mucsub:0">` unwrapper** in `MucSubPlugin`
- [ ] **Biome strict pass in CI**: clear remaining minor warnings and remove `continue-on-error: true` in `.github/workflows/ci.yml`
- [ ] **Publishing polish**: add `repository` / `keywords` in `package.json`, add `CHANGELOG.md`, verify `npm pack --dry-run`
