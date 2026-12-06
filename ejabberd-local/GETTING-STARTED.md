# Get an XMPP Server running locally

#### Prerequisites
- [`mkcert`](https://github.com/FiloSottile/mkcert) (or `openssl` for custom self-signed certs)
- [Apple `container`](https://github.com/apple/container) or Docker


## Initial Setup : 
Do this to setup your ejabberd instance

Add the following into your `/etc/hosts` file

```
127.0.0.1       ideal-fortnight.example
127.0.0.1       conference.ideal-fortnight.example
127.0.0.1       proxy.ideal-fortnight.example
127.0.0.1       pubsub.ideal-fortnight.example
127.0.0.1       upload.ideal-fortnight.example
```

- Generate local TLS certificates into `ejabberd-local/.certs` (from the repo root):
  ```bash
  sh ./ejabberd-local/make-certs.sh
  ```
- If using Apple `container`, make sure the runtime service is started:
  ```bash
  container system start
  ```
- Pull the image:
  ```bash
  # Apple container
  container image pull ghcr.io/processone/ejabberd

  # or Docker
  docker pull ghcr.io/processone/ejabberd
  ```
- Start the server from the repo root (auto-detects `container`, falling back to `docker`, or pass `container`/`docker` explicitly):
  ```bash
  npm run start-local-env
  # or explicitly:
  npm run start-local-env -- container
  npm run start-local-env -- docker
  ```
- Create your admin and E2E test users while the server is running (auto-detects `container`/`docker`, or pass `container`/`docker` explicitly):
  ```bash
  # Registers admin, alice, and bob on ideal-fortnight.example
  sh ./ejabberd-local/register-test-users.sh
  # or explicitly:
  sh ./ejabberd-local/register-test-users.sh docker
  ```
  Or register individual users manually:
  ```bash
  # Apple container
  container exec -it ejabberd ejabberdctl register admin ideal-fortnight.example passw0rd

  # or Docker
  docker exec -it ejabberd ejabberdctl register admin ideal-fortnight.example passw0rd
  ```
> The name is important as the config file `ejabberd.yml` has references to `ideal-fortnight.example` domain and the `admin` user.

## Running Live E2E Integration Tests

With `ejabberd` running and the test users registered, run the opt-in E2E suite (pointing Node to the `mkcert` root CA so TLS verification succeeds):

```bash
# macOS / Linux
NODE_EXTRA_CA_CERTS="$(mkcert -CAROOT)/rootCA.pem" npm run test:e2e

# Windows PowerShell
$env:NODE_EXTRA_CA_CERTS = "$(mkcert -CAROOT)\rootCA.pem"; npm run test:e2e
```

Override defaults with `XMPP_E2E_URL`, `XMPP_E2E_DOMAIN`, `XMPP_E2E_MUC_DOMAIN`, `XMPP_E2E_HTTP_BASE`, `XMPP_E2E_ADMIN_USER`, `XMPP_E2E_ADMIN_PASS`, `XMPP_E2E_ALICE_USER`, `XMPP_E2E_ALICE_PASS`, `XMPP_E2E_BOB_USER`, `XMPP_E2E_BOB_PASS`, and `CONTAINER_RUNTIME` if targeting another server or runtime.

> Note: This same E2E suite also runs automatically in GitHub Actions via `.github/workflows/e2e.yml`.


