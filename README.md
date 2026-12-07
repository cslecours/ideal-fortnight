# @cslecours/xmpp-ws

`@cslecours/xmpp-ws` (Ideal Fortnight) is a TypeScript XMPP over WebSocket ([RFC 7395](https://datatracker.ietf.org/doc/html/rfc7395)) client library for browsers and Node.js. It provides a high-level `XMPPClient` facade, a low-level `XMPPConnection` transport, and modular plugins covering core XMPP, modern compliance XEPs, SASL 2 / Bind 2 / FAST, and OMEMO 2 end-to-end encryption.

## Installation

This package is currently published to [GitHub Packages](https://github.com/cslecours/ideal-fortnight/packages). Configure the `@cslecours` scope in your `.npmrc` (with a GitHub personal access token that has `read:packages`):

```ini
@cslecours:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

Then install the package:

```sh
npm install @cslecours/xmpp-ws
```

- **Browsers:** Uses native `WebSocket`, `DOMParser`, `XMLSerializer`, and Web Crypto APIs with zero runtime dependencies.
- **Node.js (`>= 22.12.0`):** Uses built-in `WebSocket` and `node:crypto`, and installs `@xmldom/xmldom` automatically as an optional dependency for XML parsing/serialization.

## Quick Start

```ts
import {
  CarbonsPlugin,
  PresencePlugin,
  RosterPlugin,
  StreamManagementPlugin,
  XMPPClient,
} from "@cslecours/xmpp-ws"

const client = new XMPPClient()
const sm = client.register("sm", new StreamManagementPlugin(client.connection))
const roster = client.register("roster", new RosterPlugin(client.connection))
const presence = client.register("presence", new PresencePlugin(client.connection))
const carbons = client.register("carbons", new CarbonsPlugin(client.connection, { disco: client.disco }))

client.onMessage((msg) => {
  console.log(`[${msg.source}] ${msg.from}: ${msg.body}`)
})

await client.connect({
  // Optional: omit `url` to auto-discover via XEP-0156 (`/.well-known/host-meta`)
  url: "wss://ideal-fortnight.example:5443/ws",
  reconnect: true,
  auth: {
    domain: "ideal-fortnight.example",
    authcid: "alice",
    pass: "secret",
    resource: "web",
  },
})

await roster.getRoster()
presence.setPresence({ show: "chat" })
client.sendChatMessage("bob@ideal-fortnight.example", "Hello from Ideal Fortnight!")

// Later: tears down all registered plugins, Disco, and closes the WebSocket cleanly
await client.dispose()
```

See [src/lib/xmpp/README.md](src/lib/xmpp/README.md) for detailed plugin and extension usage examples, and [ROADMAP.md](ROADMAP.md) for the full list of implemented RFCs and XEPs.

## Local Development

### Prerequisites

- [Git](https://git-scm.com/)
- [Node.js](https://nodejs.org/) `>= 22.12.0` (managed via [Volta](https://volta.sh/), [fnm](https://github.com/Schniz/fnm), or similar)

### Setup

```sh
git clone https://github.com/cslecours/ideal-fortnight.git
cd ideal-fortnight
npm install
```

### Running the Testjig

Start the Vite dev server for the interactive browser testjig:

```sh
npm start
```

The testjig runs at `http://localhost:5173`.

### Setting Up a Local XMPP Server

For instructions on running a local `ejabberd` instance with TLS certificates and WebSocket/MUC/PubSub/MAM/HTTP Upload enabled, see [ejabberd-local/GETTING-STARTED.md](ejabberd-local/GETTING-STARTED.md).

### Scripts

```sh
npm test                # Run Vitest unit test suite
npm run test:watch      # Run Vitest in watch mode
npm run test:e2e        # Run opt-in live E2E integration tests against ejabberd-local
npm run start-local-env # Start the local ejabberd Docker / Apple container server
npm run typecheck       # Typecheck library, testjig, unit tests, E2E suite, and build declarations
npm run lint            # Run Biome checks on src/ and root config files
npm run build           # Build ESM library bundle + TypeScript declarations into dist/
```

## Contributing

Contributions are welcome! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
