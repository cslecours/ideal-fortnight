# TODO

All Phases 1–4 features plus Phase 5.1 (opt-in live E2E integration suite `npm run test:e2e`), Phase 5.2 (XEP-0092 Software Version, RFC 6121 §3.4 Subscription Pre-Approval, MucSub inbound event unwrapping, OMEMO persistence adapters), and Phase 5.3 (Biome clean pass, strict CI lint, publishing metadata, `CHANGELOG.md`) are implemented. See [ROADMAP.md](ROADMAP.md) for the full feature matrix.

## Remaining Items

- [ ] **Run `npm run test:e2e` against a running `ejabberd-local` container** to verify end-to-end server interop
- [ ] **Optional Signal Double Ratchet `OmemoCryptoEngine` adapter** for wire-compatible interop with third-party OMEMO 2 clients
- [ ] **Publish release** to npm once live E2E verification is complete
